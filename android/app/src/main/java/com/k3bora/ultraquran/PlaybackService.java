package com.k3bora.ultraquran;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps the app alive while the page plays audio in the background (recitations, radio),
 * exposes a full Android MediaSession (lockscreen, Bluetooth & Android Auto controls),
 * and shows a Royal Edition notification with vector transport icons and artwork.
 */
public class PlaybackService extends Service {
    private static final String CHANNEL = "playback";
    private static final int NOTE_ID = 7002;
    private static boolean running;
    private PowerManager.WakeLock lock;
    private MediaSession session;
    private Bitmap emblem;

    static void update(Context ctx, String title, String artist, boolean playing, boolean visible) {
        Context app = ctx.getApplicationContext();
        if (!visible) {
            if (running) app.stopService(new Intent(app, PlaybackService.class));
            return;
        }
        Intent i = new Intent(app, PlaybackService.class).setAction("update")
            .putExtra("title", title).putExtra("artist", artist).putExtra("playing", playing);
        try {
            if (running) app.startService(i);
            else if (playing) { if(Build.VERSION.SDK_INT>=26) app.startForegroundService(i); else app.startService(i); }
        } catch (Exception ignored) { }
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "UltraQuran:playback");
            lock.setReferenceCounted(false);
        }
        try {
            emblem = BitmapFactory.decodeResource(getResources(), R.drawable.royal_launcher);
        } catch (Exception ignored) { }

        session = new MediaSession(this, "UltraQuranPlayback");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { MainActivity.command("play"); }
            @Override public void onPause() { MainActivity.command("pause"); }
            @Override public void onSkipToNext() { MainActivity.command("next"); }
            @Override public void onSkipToPrevious() { MainActivity.command("prev"); }
            @Override public void onStop() { MainActivity.command("stop"); stopSelf(); }
        });
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (action != null && !"update".equals(action)) {
            MainActivity.command(action);
            if ("stop".equals(action)) { stopSelf(); return START_NOT_STICKY; }
            return START_NOT_STICKY;
        }
        String title = intent != null ? intent.getStringExtra("title") : "";
        String artist = intent != null ? intent.getStringExtra("artist") : "";
        boolean playing = intent != null && intent.getBooleanExtra("playing", false);
        updateSession(title, artist, playing);
        Notification n = note(title, artist, playing);
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(NOTE_ID, n);
        if (lock != null) {
            if (playing) lock.acquire(6 * 60 * 60 * 1000L);
            else if (lock.isHeld()) lock.release();
        }
        return START_NOT_STICKY;
    }

    private void updateSession(String title, String artist, boolean playing) {
        if (session == null) return;
        MediaMetadata.Builder mb = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title == null ? "ألترا قرآن" : title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist == null ? "" : artist);
        if (emblem != null) mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, emblem);
        session.setMetadata(mb.build());

        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP;
        int state = playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(actions)
            .setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, playing ? 1f : 0f)
            .build());
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // The WebView owns playback; if its task is gone, don't keep a ghost media session.
        MainActivity.command("stop"); stopSelf(); super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (session != null) {
            try { session.setActive(false); session.release(); } catch (Exception ignored) { }
            session = null;
        }
        if (lock != null && lock.isHeld()) lock.release();
        stopForeground(true);
        super.onDestroy();
    }

    private PendingIntent cmd(String action, int code) {
        Intent i = new Intent(this, PlaybackService.class).setAction(action);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification note(String title, String artist, boolean playing) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT>=26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "التشغيل", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openPi = PendingIntent.getActivity(this, 3, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.MediaStyle style = new Notification.MediaStyle()
            .setShowActionsInCompactView(0, 1, 2);
        if (session != null) style.setMediaSession(session.getSessionToken());

        Notification.Builder b = (Build.VERSION.SDK_INT>=26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this))
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(0xFFD9B77B)
            .setContentTitle(title == null ? "" : title)
            .setContentText(artist == null ? "" : artist)
            .setContentIntent(openPi)
            .setOngoing(playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setStyle(style)
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_media_prev), "السابق", cmd("prev", 10)).build())
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, playing ? R.drawable.ic_media_pause : R.drawable.ic_media_play), playing ? "إيقاف مؤقت" : "تشغيل", cmd(playing ? "pause" : "play", 11)).build())
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_media_next), "التالي", cmd("next", 12)).build())
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_media_close), "إغلاق", cmd("stop", 13)).build());
        if (emblem != null) b.setLargeIcon(emblem);
        return b.build();
    }
}
