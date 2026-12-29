package com.k3bora.ultraquran;

import android.app.PendingIntent;
import android.app.AlarmManager;
import android.os.Build;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/** Royal Edition Home Screen Widget displaying the next prayer time and today's schedule. */
public class PrayerWidgetProvider extends AppWidgetProvider {

    private static final String UPDATE = "com.k3bora.ultraquran.WIDGET_TICK";
    @Override public void onReceive(Context context, Intent intent) {
        if (UPDATE.equals(intent.getAction())) refreshAll(context);
        else super.onReceive(context,intent);
    }
    @Override public void onDisabled(Context ctx) { scheduleNext(ctx,0); }
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) updateOne(context, manager, id);
        scheduleFromPlan(context);
    }

    static void refreshAll(Context context) {
        try {
            Context app = context.getApplicationContext();
            AppWidgetManager mgr = AppWidgetManager.getInstance(app);
            if (mgr == null) return;
            int[] ids = mgr.getAppWidgetIds(new ComponentName(app, PrayerWidgetProvider.class));
            if (ids != null && ids.length > 0) {
                for (int id : ids) updateOne(app, mgr, id);
                scheduleFromPlan(app);
            }
        } catch (Exception ignored) { }
    }

    private static void scheduleFromPlan(Context ctx) {
        long next=Long.MAX_VALUE, now=System.currentTimeMillis();
        try {
            String json=ctx.getSharedPreferences(AdhanScheduler.PREFS,Context.MODE_PRIVATE).getString(AdhanScheduler.KEY,null);
            JSONArray items=json==null?null:new JSONObject(json).optJSONArray("items");
            for(int i=0;items!=null&&i<items.length();i++){
                long t=items.getJSONObject(i).optLong("t",0);if(t>now&&t<next)next=t;
            }
        } catch(Exception ignored){}
        long wardUntil=ctx.getSharedPreferences("uq_widget_ward",Context.MODE_PRIVATE).getLong("until",0);
        long scheduled=next==Long.MAX_VALUE?Long.MAX_VALUE:next+1100;
        if(wardUntil>now)scheduled=Math.min(scheduled,wardUntil+500);
        scheduleNext(ctx,scheduled==Long.MAX_VALUE?0:scheduled);
    }
    private static void scheduleNext(Context ctx,long when) {
        AlarmManager am=ctx.getSystemService(AlarmManager.class);if(am==null)return;
        Intent intent=new Intent(ctx,PrayerWidgetProvider.class).setAction(UPDATE);
        PendingIntent pi=PendingIntent.getBroadcast(ctx,7301,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        am.cancel(pi);if(when<=0)return;
        try {
            if(Build.VERSION.SDK_INT<31||am.canScheduleExactAlarms())am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,when,pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,when,pi);
        }catch(SecurityException ignored){am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,when,pi);}
    }
    private static void updateOne(Context ctx, AppWidgetManager mgr, int id) {
        RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_prayer);
        Intent open = new Intent(ctx, MainActivity.class)
            .putExtra("route", "#/prayer")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 41, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, pi);

        String nextName = "افتح التطبيق لتحديد موقعك";
        String nextTime = "--:--";
        StringBuilder row = new StringBuilder();

        try {
            SharedPreferences p = ctx.getSharedPreferences(AdhanScheduler.PREFS, Context.MODE_PRIVATE);
            String json = p.getString(AdhanScheduler.KEY, null);
            if (json != null) {
                JSONArray items = new JSONObject(json).optJSONArray("items");
                long now = System.currentTimeMillis();
                SimpleDateFormat fmt = new SimpleDateFormat("hh:mm a", new Locale("ar"));

                Calendar today = Calendar.getInstance();
                int curYear = today.get(Calendar.YEAR);
                int curDay = today.get(Calendar.DAY_OF_YEAR);

                boolean foundNext = false;
                for (int i = 0; items != null && i < items.length(); i++) {
                    JSONObject it = items.getJSONObject(i);
                    long t = it.optLong("t", 0);
                    String name = it.optString("name", "");
                    if (t <= 0 || name.isEmpty()) continue;

                    if (!foundNext && t > now) {
                        nextName = "صلاة " + name;
                        nextTime = fmt.format(new Date(t));
                        foundNext = true;
                    }

                    Calendar c = Calendar.getInstance();
                    c.setTimeInMillis(t);
                    if (c.get(Calendar.YEAR) == curYear && c.get(Calendar.DAY_OF_YEAR) == curDay) {
                        if (row.length() > 0) row.append("  ·  ");
                        row.append(name).append(" ").append(fmt.format(new Date(t)).replace(" ص", "").replace(" م", ""));
                    }
                }
            }
        } catch (Exception ignored) { }

        views.setTextViewText(R.id.w_next_name, nextName);
        views.setTextViewText(R.id.w_next_time, nextTime);
        if (row.length() > 0) views.setTextViewText(R.id.w_row, row.toString());

        SharedPreferences ward=ctx.getSharedPreferences("uq_widget_ward",Context.MODE_PRIVATE);
        String label=ward.getLong("until",0)>System.currentTimeMillis()?ward.getString("label","افتح وردك اليومي"):"افتح وردك اليومي";
        views.setTextViewText(R.id.w_ward,label);
        Intent openWard = new Intent(ctx, MainActivity.class).putExtra("route","#/khatma/daily")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        views.setOnClickPendingIntent(R.id.w_ward,PendingIntent.getActivity(ctx,42,openWard,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
        mgr.updateAppWidget(id, views);
    }
}

