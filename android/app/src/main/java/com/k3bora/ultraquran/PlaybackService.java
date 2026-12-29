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
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.net.Uri;
import android.util.LruCache;

import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.util.HashSet;
import java.util.Set;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps the app alive while the page plays audio in the background (recitations, radio),
 * exposes a full Android MediaSession with live seekbar + reciter artwork (lockscreen,
 * Bluetooth & Android Auto controls), and shows a Royal Edition notification.
 */
public class PlaybackService extends Service {
    private static final String CHANNEL = "playback";
    private static final int NOTE_ID = 7002;
    private static boolean running;

    private static final LruCache<String, Bitmap> ART_CACHE = new LruCache<>(16);
    private static final ExecutorService ART_EXEC = Executors.newSingleThreadExecutor();

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock lock;
    private MediaSession session;
    private Bitmap emblem;

    private String curTitle = "";
    private String curArtist = "";
    private String curArtUrl = "";
    private long curPosMs = -1;
    private long curDurMs = -1;
    private boolean curPlaying = false;
    private float curRate = 1f;
    private long curUpdated = 0L;
    private final Set<String> pendingArt = new HashSet<>();
    private final LruCache<String, Long> artFailures = new LruCache<>(32);
    private static boolean safeArtwork(String url) {
        try {
            Uri u=Uri.parse(url);
            return "https".equals(u.getScheme()) && MainActivity.HOST.equals(u.getHost())
                && (u.getPort()==-1 || u.getPort()==443) && u.getUserInfo()==null
                && u.getPath()!=null && u.getPath().matches("/UltraQuran/img/(?:p|lp)/[A-Za-z0-9_.%~-]+\\.webp");
        } catch(Exception e) { return false; }
    }

    static void update(Context ctx, String title, String artist, boolean playing, boolean visible) {
        updateEx(ctx, title, artist, "", -1, -1, 1f, playing, visible);
    }

    static void updateEx(Context ctx, String title, String artist, String artUrl,
                         long posMs, long durMs, float rate, boolean playing, boolean visible) {
        Context app = ctx.getApplicationContext();
        if (!visible) {
            if (running) app.stopService(new Intent(app, PlaybackService.class));
            return;
        }
        Intent i = new Intent(app, PlaybackService.class).setAction("update")
            .putExtra("title", title == null ? "" : title)
            .putExtra("artist", artist == null ? "" : artist)
            .putExtra("artUrl", safeArtwork(artUrl) ? artUrl : "")
            .putExtra("posMs", posMs)
            .putExtra("durMs", durMs)
            .putExtra("rate", Math.max(0.25f, Math.min(3f, rate)))
            .putExtra("playing", playing);
        try {
            if (running) app.startService(i);
            else if (playing) {
                if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(i);
                else app.startService(i);
            }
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
            @Override public void onSeekTo(long pos) { MainActivity.command("seek:" + pos); }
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
        curTitle = intent != null ? intent.getStringExtra("title") : "";
        curArtist = intent != null ? intent.getStringExtra("artist") : "";
        curArtUrl = intent != null ? intent.getStringExtra("artUrl") : "";
        curPosMs = intent != null ? intent.getLongExtra("posMs", -1) : -1;
        curDurMs = intent != null ? intent.getLongExtra("durMs", -1) : -1;
        curPlaying = intent != null && intent.getBooleanExtra("playing", false);
        curRate = intent != null ? intent.getFloatExtra("rate",1f) : 1f;
        curUpdated = SystemClock.elapsedRealtime();

        Bitmap art = resolveArt(curArtUrl);
        publish(art);

        if (lock != null) {
            if (curPlaying && !lock.isHeld()) lock.acquire(6 * 60 * 60 * 1000L);
            else if (lock.isHeld()) lock.release();
        }
        return START_NOT_STICKY;
    }

    private Bitmap resolveArt(String url) {
        if (!safeArtwork(url)) return emblem;
        Bitmap cached = ART_CACHE.get(url);
        if (cached != null) return cached;
        Long fail=artFailures.get(url);
        if (fail!=null && SystemClock.elapsedRealtime()-fail<60000L) return emblem;
        if (pendingArt.contains(url) || pendingArt.size()>=3) return emblem;
        final String targetUrl=url;
        pendingArt.add(targetUrl);
        ART_EXEC.execute(() -> {
            Bitmap loaded=fetchBitmap(targetUrl);
            mainHandler.post(() -> {
                pendingArt.remove(targetUrl);
                if(loaded==null) { artFailures.put(targetUrl,SystemClock.elapsedRealtime());return; }
                ART_CACHE.put(targetUrl,loaded);
                if(running && session!=null && targetUrl.equals(curArtUrl)) publish(loaded);
            });
        });
        return emblem;
    }

    private static Bitmap fetchBitmap(String urlStr) {
        if(!safeArtwork(urlStr))return null;
        HttpURLConnection conn=null;
        try {
            conn=(HttpURLConnection)new URL(urlStr).openConnection();
            conn.setConnectTimeout(4000);conn.setReadTimeout(4000);conn.setInstanceFollowRedirects(false);
            if(conn.getResponseCode()!=200 || conn.getContentLength()>1500000)return null;
            byte[] bytes;
            try(InputStream in=conn.getInputStream(); ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];int n;
                while((n=in.read(buf))!=-1){if(out.size()+n>1500000)return null;out.write(buf,0,n);}
                bytes=out.toByteArray();
            }
            BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
            BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
            if(opts.outWidth<=0||opts.outHeight<=0||opts.outWidth>8192||opts.outHeight>8192)return null;
            opts.inJustDecodeBounds=false;opts.inSampleSize=1;
            while(Math.max(opts.outWidth,opts.outHeight)/opts.inSampleSize>640)opts.inSampleSize*=2;
            Bitmap bmp=BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
            if(bmp==null)return null;
            int max=320;
            if(bmp.getWidth()>max||bmp.getHeight()>max){
                float scale=Math.min((float)max/bmp.getWidth(),(float)max/bmp.getHeight());
                Bitmap scaled=Bitmap.createScaledBitmap(bmp,Math.max(1,Math.round(bmp.getWidth()*scale)),Math.max(1,Math.round(bmp.getHeight()*scale)),true);
                if(scaled!=bmp)bmp.recycle();return scaled;
            }
            return bmp;
        }catch(Exception e){return null;}finally{if(conn!=null)conn.disconnect();}
    }

    private void publish(Bitmap art) {
        updateSession(curTitle, curArtist, art, curPosMs, curDurMs, curPlaying);
        Notification n = note(curTitle, curArtist, art, curPlaying);
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(NOTE_ID, n);
    }

    private void updateSession(String title, String artist, Bitmap art, long posMs, long durMs, boolean playing) {
        if (session == null) return;
        MediaMetadata.Builder mb = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title == null || title.isEmpty() ? "ألترا قرآن" : title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist == null ? "" : artist);
        if (durMs > 0) mb.putLong(MediaMetadata.METADATA_KEY_DURATION, durMs);
        if (art != null) mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        session.setMetadata(mb.build());

        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP;
        if (durMs > 0) actions |= PlaybackState.ACTION_SEEK_TO;
        int state = playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        long pos = posMs >= 0 ? posMs : PlaybackState.PLAYBACK_POSITION_UNKNOWN;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(actions)
            .setState(state, pos, playing ? curRate : 0f, curUpdated)
            .build());
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        MainActivity.command("stop");
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        mainHandler.removeCallbacksAndMessages(null);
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

    private Notification note(String title, String artist, Bitmap art, boolean playing) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "التشغيل", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openPi = PendingIntent.getActivity(this, 3, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.MediaStyle style = new Notification.MediaStyle()
            .setShowActionsInCompactView(0, 1, 2);
        if (session != null) style.setMediaSession(session.getSessionToken());

        Notification.Builder b = (Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this))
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
        if (art != null) b.setLargeIcon(art);
        return b.build();
    }
}
