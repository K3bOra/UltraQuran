package com.k3bora.ultraquran;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Calendar;

final class ReminderScheduler {
    static final String PRAYER = "com.k3bora.ultraquran.PRAYER_REMINDER";
    static final String READING = "com.k3bora.ultraquran.READING_REMINDER";
    static final String WHEN = "when";
    private static final String PRAYER_CHANNEL = "prayer_reminders";
    private static final String READING_CHANNEL = "reading_reminders";
    private static final String PREFS = "reminders";
    private static final String SETTINGS = "settings";
    private static final String NEXT_READING = "nextReading";
    private static final String SEQUENCE = "sequence";
    private static final long MINUTE = 60_000L;
    private static final String[] PRAYERS = {"fajr", "dhuhr", "asr", "maghrib", "isha"};

    private ReminderScheduler() { }

    static JSONObject settings(Context ctx) {
        try {
            return new JSONObject(prefs(ctx).getString(SETTINGS, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    static synchronized boolean save(Context ctx, String json) {
        try {
            JSONObject selection = new JSONObject(json);
            if (selection.optBoolean("reading") && topics(selection) == 0) return false;
            JSONObject previous = settings(ctx);
            boolean timingChanged = interval(previous) != interval(selection) ||
                startMinute(previous) != startMinute(selection) || endMinute(previous) != endMinute(selection);
            prefs(ctx).edit().putString(SETTINGS, selection.toString()).apply();
            refreshPrayer(ctx);
            scheduleReading(ctx, selection, System.currentTimeMillis(), timingChanged);
            return true;
        } catch (JSONException e) {
            return false;
        }
    }

    static synchronized void restore(Context ctx, boolean clockChanged) {
        refreshPrayer(ctx);
        scheduleReading(ctx, settings(ctx), System.currentTimeMillis(), clockChanged);
    }

    static synchronized void refreshPrayer(Context ctx) {
        schedulePrayer(ctx, settings(ctx), 0);
    }

    static synchronized void onAlarm(Context ctx, String action, long when) {
        JSONObject selection = settings(ctx);
        if (PRAYER.equals(action)) {
            schedulePrayer(ctx, selection, when);
        } else if (READING.equals(action) && when != 0 && when == prefs(ctx).getLong(NEXT_READING, 0)) {
            long now = System.currentTimeMillis();
            int mask = topics(selection);
            if (now >= when && now - when < interval(selection) * MINUTE &&
                selection.optBoolean("reading") && mask != 0 && withinReadingHours(selection, now)) {
                int sequence = prefs(ctx).getInt(SEQUENCE, 0);
                int id = ReminderContent.pick(mask, sequence);
                JSONObject item = ReminderContent.item(id);
                String body = item.optString("text") + "\n" + item.optString("source");
                if (notify(ctx, READING_CHANNEL, 7120, item.optString("title"), body, "#/prayer/reminders/read/" + id)) {
                    prefs(ctx).edit().putInt(SEQUENCE, sequence + 1).apply();
                }
            }
            scheduleReading(ctx, selection, now, true);
        }
    }

    private static void schedulePrayer(Context ctx, JSONObject selection, long firedAt) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        String saved = ctx.getSharedPreferences(AdhanScheduler.PREFS, Context.MODE_PRIVATE)
            .getString(AdhanScheduler.KEY, "{}");
        long next = Long.MAX_VALUE;
        long now = System.currentTimeMillis();
        try {
            JSONArray items = new JSONObject(saved).optJSONArray("items");
            JSONObject iqama = selection.optJSONObject("iqama");
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject prayer = items.optJSONObject(i);
                if (prayer == null) continue;
                int index = prayerIndex(prayer.optString("k"));
                long adhanAt = prayer.optLong("t", 0);
                if (index < 0 || adhanAt <= 0) continue;
                String name = prayer.optString("name");
                if (selection.optBoolean("before")) {
                    long at = adhanAt - 5 * MINUTE;
                    if (at > now) next = Math.min(next, at);
                    if (at == firedAt && at <= now && now < adhanAt) {
                        long remaining = (adhanAt - now + MINUTE - 1) / MINUTE;
                        String body = remaining == 1 ? "فاضل دقيقة على الأذان." : "فاضل " + remaining + " دقايق على الأذان.";
                        notify(ctx, PRAYER_CHANNEL, 7100 + index, "اقترب موعد صلاة " + name, body, "#/prayer");
                    }
                }
                int minutes = iqama == null ? 0 : iqama.optInt(PRAYERS[index], 0);
                if (minutes >= 1 && minutes <= 90) {
                    long at = adhanAt + minutes * MINUTE;
                    if (at > now) next = Math.min(next, at);
                    if (at == firedAt && at <= now && now - at < 5 * MINUTE) {
                        notify(ctx, PRAYER_CHANNEL, 7110 + index, "موعد إقامة " + name,
                            "حسب التوقيت اللي حددته للإقامة بعد الأذان.", "#/prayer");
                    }
                }
            }
        } catch (JSONException ignored) { }
        PendingIntent alarm = pending(ctx, PRAYER, next);
        if (next == Long.MAX_VALUE) alarms.cancel(alarm);
        else AdhanScheduler.setPrayerAlarm(ctx, alarms, next, alarm);
    }

    private static void scheduleReading(Context ctx, JSONObject selection, long now, boolean restart) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        SharedPreferences p = prefs(ctx);
        if (!selection.optBoolean("reading") || topics(selection) == 0) {
            alarms.cancel(pending(ctx, READING, 0));
            p.edit().remove(NEXT_READING).apply();
            return;
        }
        long previous = p.getLong(NEXT_READING, 0);
        long next = !restart && previous > now && withinReadingHours(selection, previous)
            ? previous : nextReading(selection, now);
        p.edit().putLong(NEXT_READING, next).apply();
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending(ctx, READING, next));
    }

    static long nextReading(JSONObject selection, long now) {
        long candidate = now + interval(selection) * MINUTE;
        if (withinReadingHours(selection, now) && withinReadingHours(selection, candidate)) return candidate;
        Calendar start = Calendar.getInstance();
        start.setTimeInMillis(now);
        int minutes = startMinute(selection);
        start.set(Calendar.HOUR_OF_DAY, minutes / 60);
        start.set(Calendar.MINUTE, minutes % 60);
        start.set(Calendar.SECOND, 0);
        start.set(Calendar.MILLISECOND, 0);
        if (start.getTimeInMillis() <= now) start.add(Calendar.DAY_OF_YEAR, 1);
        return start.getTimeInMillis();
    }

    static boolean withinReadingHours(JSONObject selection, long time) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(time);
        int minute = c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE);
        int start = startMinute(selection);
        int end = endMinute(selection);
        if (start == end) return true;
        if (start < end) return start <= minute && minute < end;
        return minute >= start || minute < end;
    }

    private static int startMinute(JSONObject selection) {
        return Math.max(0, Math.min(1439, selection.optInt("start", 8 * 60)));
    }

    private static int endMinute(JSONObject selection) {
        return Math.max(0, Math.min(1439, selection.optInt("end", 22 * 60)));
    }

    private static int interval(JSONObject selection) {
        int minutes = selection.optInt("interval", 30);
        return minutes == 60 || minutes == 120 ? minutes : 30;
    }

    private static int topics(JSONObject selection) {
        return selection.optInt("topics", ReminderContent.ALL) & ReminderContent.ALL;
    }

    private static int prayerIndex(String key) {
        for (int i = 0; i < PRAYERS.length; i++) if (PRAYERS[i].equals(key)) return i;
        return -1;
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static PendingIntent pending(Context ctx, String action, long time) {
        Intent intent = new Intent(ctx, ReminderReceiver.class).setAction(action).putExtra(WHEN, time);
        return PendingIntent.getBroadcast(ctx, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean notify(Context ctx, String channel, int id, String title, String body, String route) {
        NotificationManager manager = ctx.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return false;
        boolean prayer = PRAYER_CHANNEL.equals(channel);
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            if (manager.getNotificationChannel(channel) == null) {
                NotificationChannel settings = new NotificationChannel(channel,
                    prayer ? "تذكيرات الصلاة" : "الأذكار والأحاديث والآيات",
                    prayer ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_LOW);
                manager.createNotificationChannel(settings);
            }
            if (manager.getNotificationChannel(channel).getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
            builder = new Notification.Builder(ctx, channel);
        } else {
            builder = new Notification.Builder(ctx).setPriority(prayer ? Notification.PRIORITY_DEFAULT : Notification.PRIORITY_LOW);
            if (prayer) builder.setDefaults(Notification.DEFAULT_SOUND);
        }
        Intent open = new Intent(ctx, MainActivity.class).putExtra("route", route);
        PendingIntent tap = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager.notify(id, builder.setSmallIcon(R.drawable.ic_stat).setColor(0xFFD9B36C)
            .setContentTitle(title).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
            .setCategory(Notification.CATEGORY_REMINDER).setContentIntent(tap).setAutoCancel(true).build());
        return true;
    }
}
