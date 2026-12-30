package com.k3bora.ultraquran;

import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Recitation downloads owned by this app and handled by Android while the WebView is closed. */
final class OfflineDownloads {
    private static final String PATH = "/UltraQuran/__offline_audio/";
    private static final String[] HOSTS = {
        "mp3quran.net", "quranicaudio.com", "islamic.network", "archive.org",
        "quran.com", "qurancdn.com", "everyayah.com", "alquran.cloud"
    };
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)", Pattern.CASE_INSENSITIVE);
    private final Context context;
    private final DownloadManager manager;
    private final SharedPreferences storage;

    OfflineDownloads(Context context) {
        this.context = context.getApplicationContext();
        manager = context.getSystemService(DownloadManager.class);
        storage = context.getSharedPreferences("offline_recitations", Context.MODE_PRIVATE);
    }

    static boolean isWebsite(Uri uri) {
        return "https".equals(uri.getScheme()) && MainActivity.HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && uri.getPath() != null && uri.getPath().startsWith("/UltraQuran/");
    }

    private static boolean supportedSource(Uri uri) {
        if (!"https".equals(uri.getScheme()) || uri.getUserInfo() != null) return false;
        if (uri.getPort() != -1 && uri.getPort() != 443) return false;
        if (isWebsite(uri)) return true;
        String host = uri.getHost();
        if (host == null) return false;
        host = host.toLowerCase(Locale.ROOT);
        for (String domain : HOSTS) {
            if (host.equals(domain) || host.endsWith("." + domain)) return true;
        }
        return false;
    }

    synchronized String handle(String action, String arguments) {
        if (manager == null) return "null";
        try {
            switch (action) {
                case "enqueue": return enqueue(new JSONArray(arguments)).toString();
                case "list": return list().toString();
                case "verify": {
                    String key = new JSONArray("[" + arguments + "]").getString(0);
                    long id = findId(key);
                    if (id < 0 || status(id) != DownloadManager.STATUS_SUCCESSFUL) return "false";
                    try (ParcelFileDescriptor fd = manager.openDownloadedFile(id);
                         Cursor c = manager.query(new DownloadManager.Query().setFilterById(id))) {
                        if(c==null||!c.moveToFirst()) return "false";
                        long size=c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                        long total=c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                        return String.valueOf(size>0&&fd.getStatSize()==size&&(total<=0||size==total));
                    } catch(Exception e){return "false";}
                }
                case "remove": {
                    String key = new JSONArray("[" + arguments + "]").getString(0);
                    long id = findId(key);
                    if (id < 0) return "true";
                    manager.remove(id);
                    return String.valueOf(storage.edit().remove(Long.toString(id)).commit());
                }
                default: return "null";
            }
        } catch (Exception ignored) {
            return "null";
        }
    }

    private long findId(String url) {
        for (Map.Entry<String, ?> entry : storage.getAll().entrySet()) {
            try {
                JSONObject track = new JSONObject((String) entry.getValue());
                if (url.equals(track.getString("u"))) return Long.parseLong(entry.getKey());
            } catch (Exception ignored) { }
        }
        return -1;
    }

    private JSONArray enqueue(JSONArray tracks) {
        JSONArray success = new JSONArray();
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject track = tracks.optJSONObject(i);
            if (track == null) continue;
            String url = track.optString("u");
            Uri uri = Uri.parse(url);
            if (url.length() > 3000 || !supportedSource(uri) || track.optBoolean("live") || track.optBoolean("v")) continue;
            try {
                long old = findId(url);
                if (old >= 0 && status(old) != DownloadManager.STATUS_FAILED) {
                    success.put(url);
                    continue;
                }
                String title = track.optString("t", "تلاوة");
                DownloadManager.Request request = new DownloadManager.Request(uri)
                        .setTitle(title.length() > 160 ? title.substring(0, 160) : title)
                        .setDescription("ألترا قرآن · حفظ بدون نت")
                        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        .setAllowedOverRoaming(false)
                        .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_MUSIC,
                                "recitation-" + UUID.randomUUID() + ".audio");
                if (track.optBoolean("uqWifiOnly")) {
                    request.setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI);
                    request.setAllowedOverMetered(false);
                }
                long id = manager.enqueue(request);
                track.put("at", System.currentTimeMillis());
                SharedPreferences.Editor edit = storage.edit().putString(Long.toString(id), track.toString());
                if (old >= 0) edit.remove(Long.toString(old));
                if (!edit.commit()) {
                    manager.remove(id);
                    continue;
                }
                if (old >= 0) manager.remove(old);
                success.put(url);
            } catch (Exception ignored) { }
        }
        return success;
    }

    private int status(long id) {
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(id))) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
        }
        return DownloadManager.STATUS_FAILED;
    }

    private JSONArray list() throws Exception {
        Map<Long, JSONObject> tracks = new LinkedHashMap<>();
        for (Map.Entry<String, ?> entry : storage.getAll().entrySet()) {
            try {
                tracks.put(Long.parseLong(entry.getKey()), new JSONObject((String) entry.getValue()));
            } catch (Exception ignored) { }
        }
        JSONArray result = new JSONArray();
        if (tracks.isEmpty()) return result;
        // Query Android's rows once. Missing rows are shown as retryable, never as saved.
        try (Cursor cursor = manager.query(new DownloadManager.Query())) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_ID);
                int stateCol = cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS);
                int sizeCol = cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR);
                int totalCol = cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES);
                while (cursor.moveToNext()) {
                    long id = cursor.getLong(idCol);
                    JSONObject track = tracks.remove(id);
                    if (track == null) continue;
                    long size = cursor.getLong(sizeCol);
                    String state = switch (cursor.getInt(stateCol)) {
                        case DownloadManager.STATUS_SUCCESSFUL -> size > 0 && (cursor.getLong(totalCol)<=0||cursor.getLong(totalCol)==size) ? "saved" : "failed";
                        case DownloadManager.STATUS_RUNNING -> "active";
                        case DownloadManager.STATUS_PAUSED -> "paused";
                        case DownloadManager.STATUS_PENDING -> "queued";
                        default -> "failed";
                    };
                    if ("saved".equals(state)) {
                        try (ParcelFileDescriptor fd = manager.openDownloadedFile(id)) {
                            if (fd == null || (fd.getStatSize() >= 0 && fd.getStatSize() != size)) state = "failed";
                        } catch (Exception missing) { state = "failed"; }
                    }
                    result.put(row(id, track, state, size, cursor.getLong(totalCol)));
                }
            }
        }
        for (Map.Entry<Long, JSONObject> missing : tracks.entrySet()) result.put(row(missing.getKey(), missing.getValue(), "failed", 0, 0));
        return result;
    }

    private JSONObject row(long id, JSONObject track, String state, long size, long total) throws Exception {
        return new JSONObject().put("id", Long.toString(id)).put("track", track).put("state", state)
                .put("at", track.optLong("at")).put("size", size).put("total", total);
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        Uri uri = request.getUrl();
        String path = uri.getPath();
        if (!isWebsite(uri) || path == null || !path.startsWith(PATH)) return null;
        if (manager == null || !"GET".equals(request.getMethod()) || request.isForMainFrame()) {
            return empty(404, "Not Found", Collections.emptyMap());
        }
        ParcelFileDescriptor file = null;
        try {
            long id = Long.parseLong(path.substring(PATH.length()));
            if (!storage.contains(Long.toString(id))) return empty(404, "Not Found", Collections.emptyMap());
            file = manager.openDownloadedFile(id);
            long length = file.getStatSize();
            if (length <= 0) {
                file.close();
                return empty(404, "Not Found", Collections.emptyMap());
            }
            String range = null;
            for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
            }
            long from = 0;
            long to = length - 1;
            if (range != null) {
                Matcher match = RANGE.matcher(range);
                if (!match.matches() || (match.group(1).isEmpty() && match.group(2).isEmpty())) {
                    file.close();
                    return empty(416, "Range Not Satisfiable", Collections.singletonMap("Content-Range", "bytes */" + length));
                }
                if (match.group(1).isEmpty()) from = Math.max(0, length - Long.parseLong(match.group(2)));
                else {
                    from = Long.parseLong(match.group(1));
                    if (!match.group(2).isEmpty()) to = Math.min(to, Long.parseLong(match.group(2)));
                }
                if (from > to) {
                    file.close();
                    return empty(416, "Range Not Satisfiable", Collections.singletonMap("Content-Range", "bytes */" + length));
                }
            }
            long count = to - from + 1;
            String mime = manager.getMimeTypeForDownloadedFile(id);
            if (mime == null || !mime.startsWith("audio/")) mime = "audio/mpeg";
            Map<String, String> headers = new HashMap<>();
            headers.put("Content-Length", String.valueOf(count));
            headers.put("Accept-Ranges", "bytes");
            headers.put("Cache-Control", "no-store");
            if (range != null) headers.put("Content-Range", "bytes " + from + "-" + to + "/" + length);

            ParcelFileDescriptor.AutoCloseInputStream audio = new ParcelFileDescriptor.AutoCloseInputStream(file);
            audio.getChannel().position(from);
            return new WebResourceResponse(mime, null, range == null ? 200 : 206,
                    range == null ? "OK" : "Partial Content", headers, new AudioRange(audio, count));
        } catch (Exception ignored) {
            if (file != null) try { file.close(); } catch (IOException ignoredClose) { }
            return empty(404, "Not Found", Collections.emptyMap());
        }
    }

    private static WebResourceResponse empty(int code, String reason, Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    private static final class AudioRange extends FilterInputStream {
        private long left;

        AudioRange(InputStream audio, long length) { super(audio); left = length; }

        @Override
        public int read() throws IOException {
            if (left <= 0) return -1;
            int next = in.read();
            if (next >= 0) left--;
            return next;
        }

        @Override
        public int read(byte[] bytes, int offset, int length) throws IOException {
            if (length == 0) return 0;
            if (left <= 0) return -1;
            int count = in.read(bytes, offset, (int) Math.min(left, length));
            if (count > 0) left -= count;
            return count;
        }
    }
}
