package com.k3bora.ultraquran;

import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

/** Methods the web page can call as window.UltraQuranNative.* */
public class Bridge {
    private final Context ctx;

    Bridge(Context ctx) { this.ctx = ctx.getApplicationContext(); }

    static String quote(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    @JavascriptInterface
    public String version() { return BuildConfigLite.VERSION; }

    @JavascriptInterface
    public boolean offlineDownloadsSupported() { return true; }

    @JavascriptInterface
    public boolean wifiDownloadsSupported() { return true; }

    @JavascriptInterface
    public boolean voiceSearchSupported() { return true; }

    @JavascriptInterface
    public void setWidgetWard(String label,long until) {
        long now=System.currentTimeMillis();
        if(label==null||label.length()>96||until<now||until>now+172800000L)return;
        android.content.SharedPreferences p=ctx.getSharedPreferences("uq_widget_ward",Context.MODE_PRIVATE);
        if(label.equals(p.getString("label",""))&&until==p.getLong("until",0))return;
        p.edit().putString("label",label).putLong("until",until).apply();
        PrayerWidgetProvider.refreshAll(ctx);
    }

    @JavascriptInterface
    public boolean shortAdhanEnabled() { return AdhanScheduler.shortAdhanEnabled(ctx); }

    @JavascriptInterface
    public void setShortAdhanEnabled(boolean enabled) { AdhanScheduler.setShortAdhanEnabled(ctx, enabled); }

    @JavascriptInterface
    public String shortAdhanVoice() { return AdhanScheduler.shortAdhanVoice(ctx); }

    @JavascriptInterface
    public void setShortAdhanVoice(String voice) { AdhanScheduler.setShortAdhanVoice(ctx, voice); }

    /** Each prayer includes its time, label, adhan URL and whether audio is enabled. */
    @JavascriptInterface
    public void schedulePrayers(String json) {
        android.content.SharedPreferences prefs=ctx.getSharedPreferences(AdhanScheduler.PREFS, Context.MODE_PRIVATE);
        if(json.equals(prefs.getString(AdhanScheduler.KEY,null)))return;
        prefs.edit().putString(AdhanScheduler.KEY,json).apply();
        AdhanScheduler.reschedule(ctx);
        ReminderScheduler.refreshPrayer(ctx);
        AdhanCache.prefetch(ctx, json);
    }

    @JavascriptInterface
    public void clearPrayers() {
        android.content.SharedPreferences prefs=ctx.getSharedPreferences(AdhanScheduler.PREFS,Context.MODE_PRIVATE);
        if(!prefs.contains(AdhanScheduler.KEY))return;
        prefs.edit().remove(AdhanScheduler.KEY).apply();
        AdhanScheduler.reschedule(ctx);
        ReminderScheduler.refreshPrayer(ctx);
    }

    @JavascriptInterface
    public String reminderSettings() { return ReminderScheduler.settings(ctx).toString(); }

    @JavascriptInterface
    public boolean saveReminderSettings(String json) { return ReminderScheduler.save(ctx, json); }

    @JavascriptInterface
    public String reminderReading(int id) { return ReminderContent.item(id).toString(); }

    @JavascriptInterface
    public boolean notificationsEnabled() {
        NotificationManager manager = ctx.getSystemService(NotificationManager.class);
        return manager != null && manager.areNotificationsEnabled();
    }

    /** Plays a test adhan through the native player in a few seconds (works with the screen locked). */
    @JavascriptInterface
    public void testAdhan(String name, String url, int seconds) {
        AdhanScheduler.scheduleTest(ctx, name, url, Math.max(3, seconds));
    }

    @JavascriptInterface
    public void stopAdhan() { ctx.stopService(new Intent(ctx, AdhanService.class)); }

    @JavascriptInterface
    public void playbackState(String title, String artist, boolean playing, boolean visible) {
        PlaybackService.update(ctx, title, artist, playing, visible);
    }

    @JavascriptInterface
    public void playbackStateEx(String title, String artist, String artUrl, long posMs, long durMs, double rate, boolean playing, boolean visible) {
        PlaybackService.updateEx(ctx, title, artist, artUrl, posMs, durMs, (float)rate, playing, visible);
    }

    @JavascriptInterface
    public boolean backupSupported() { return true; }

    @JavascriptInterface
    public void openAppUpdate() { MainActivity.openVerifiedApk(); }

    @JavascriptInterface
    public boolean exactAlarms() {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    @JavascriptInterface
    public boolean batteryFree() {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }

    @SuppressLint("BatteryLife")
    @JavascriptInterface
    public void openBatterySettings() {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        } catch (Exception e) {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        }
    }

    @JavascriptInterface
    public void openNotificationSettings() {
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
    }

    @JavascriptInterface
    public boolean royalCardSupported() { return true; }

    @JavascriptInterface
    public void setKeepScreenOn(boolean on) {
        MainActivity.setKeepScreenOn(on);
    }

    @JavascriptInterface
    public void setThemeColor(String hex, boolean lightBar) {
        MainActivity.setSystemBarColor(hex, lightBar);
    }
}
