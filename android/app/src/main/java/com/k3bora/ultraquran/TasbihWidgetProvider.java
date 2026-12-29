package com.k3bora.ultraquran;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.widget.RemoteViews;

/** Interactive Royal Edition Home Screen Tasbih Widget — tap directly to count. */
public class TasbihWidgetProvider extends AppWidgetProvider {
    private static final String ACTION_TAP = "com.k3bora.ultraquran.TASBIH_TAP";
    private static final String ACTION_RESET = "com.k3bora.ultraquran.TASBIH_RESET";
    private static final String PREFS = "uq_tasbih_widget";
    private static final String[] PHRASES = {
        "سبحان الله",
        "الحمد لله",
        "الله أكبر",
        "لا إله إلا الله",
        "أستغفر الله العظيم"
    };

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) render(ctx, mgr, id);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        String act = intent != null ? intent.getAction() : null;
        if (ACTION_TAP.equals(act) || ACTION_RESET.equals(act)) {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            int count = p.getInt("count", 0);
            int idx = p.getInt("idx", 0);
            if (ACTION_RESET.equals(act)) {
                count = 0;
            } else {
                count++;
                boolean completedRound = (count == 33);
                if (count > 33) {
                    count = 1;
                    idx = (idx + 1) % PHRASES.length;
                }
                vibratePulse(ctx, completedRound);
            }
            p.edit().putInt("count", count).putInt("idx", idx).apply();
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            if (mgr != null) {
                int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, TasbihWidgetProvider.class));
                for (int id : ids) render(ctx, mgr, id);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private static void vibratePulse(Context ctx, boolean milestone) {
        try {
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) {
                if (milestone) {
                    v.vibrate(VibrationEffect.createWaveform(new long[]{0, 22, 55, 36}, -1));
                } else {
                    v.vibrate(VibrationEffect.createOneShot(18, VibrationEffect.DEFAULT_AMPLITUDE));
                }
            } else {
                v.vibrate(milestone ? 45 : 18);
            }
        } catch (Exception ignored) { }
    }

    private static void render(Context ctx, AppWidgetManager mgr, int id) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int count = p.getInt("count", 0);
        int idx = p.getInt("idx", 0) % PHRASES.length;

        RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_tasbih);
        views.setTextViewText(R.id.wt_phrase, PHRASES[idx]);
        views.setTextViewText(R.id.wt_count, String.valueOf(count) + " / 33");

        Intent tapI = new Intent(ctx, TasbihWidgetProvider.class).setAction(ACTION_TAP);
        PendingIntent tapPi = PendingIntent.getBroadcast(ctx, 61, tapI, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.wt_tap_area, tapPi);

        Intent rstI = new Intent(ctx, TasbihWidgetProvider.class).setAction(ACTION_RESET);
        PendingIntent rstPi = PendingIntent.getBroadcast(ctx, 62, rstI, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.wt_reset, rstPi);

        mgr.updateAppWidget(id, views);
    }
}
