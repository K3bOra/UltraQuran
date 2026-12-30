package com.k3bora.ultraquran;

import android.Manifest;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.util.Rational;
import android.content.Intent;
import android.content.ClipData;
import android.util.Base64;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JsPromptResult;
import android.webkit.PermissionRequest;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.content.ComponentName;
import android.content.res.Configuration;
import java.nio.charset.StandardCharsets;
import android.widget.FrameLayout;

import java.lang.ref.WeakReference;

public class MainActivity extends Activity {
    static final String HOME = "https://k3bora.github.io/UltraQuran/";
    static final String HOST = "k3bora.github.io";
    private static final int REQ_LOCATION = 11;
    private static final int REQ_NOTIFY = 12;

    static WeakReference<MainActivity> current = new WeakReference<>(null);

    WebView web;
    private FrameLayout root;
    private View fullView;
    private WebChromeClient.CustomViewCallback fullCallback;
    private static final int REQ_CARD_SAVE=14;
    private File pendingCard;
    private static final int REQ_BACKUP_SAVE=15, REQ_BACKUP_IMPORT=16;
    private static final int REQ_VOICE_SEARCH=17, REQ_RECORD_AUDIO=18;
    private PermissionRequest pendingMic;
    private String pendingBackup;
    private ValueCallback<Uri[]> fileCallback;
    private String geoOrigin;
    private GeolocationPermissions.Callback geoCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        current = new WeakReference<>(this);
        File cards=new File(getCacheDir(),"royal-cards");File[] files=cards.listFiles();
        if(files!=null)for(File f:files)if(System.currentTimeMillis()-f.lastModified()>86400000L)f.delete();
        getWindow().setStatusBarColor(Color.parseColor("#0B0E10"));
        getWindow().setNavigationBarColor(Color.parseColor("#0B0E10"));

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0B0E10"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0B0E10"));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setGeolocationEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " UltraQuranApp/" + BuildConfigLite.VERSION);
        web.addJavascriptInterface(new Bridge(this), "UltraQuranNative");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        OfflineDownloads downloads = new OfflineDownloads(this);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return downloads.intercept(request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                // YouTube and other players embedded in the page load inside it, not in another app
                if (!req.isForMainFrame()) return false;
                if (HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/UltraQuran")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback=callback;
                try {
                    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                    pick.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/json","text/plain","application/octet-stream"});
                    startActivityForResult(pick,REQ_BACKUP_IMPORT);return true;
                }catch(Exception e){fileCallback=null;callback.onReceiveValue(null);return true;}
            }
            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String value, JsPromptResult result) {
                if ("uq-voice:search".equals(message)) {
                    if(url==null||!OfflineDownloads.isWebsite(Uri.parse(url))){result.cancel();return true;}
                    try{
                        Intent speech=new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL,android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE,"ar-EG")
                            .putExtra(android.speech.RecognizerIntent.EXTRA_MAX_RESULTS,3)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT,"ابحث عن قارئ أو سورة");
                        startActivityForResult(speech,REQ_VOICE_SEARCH);result.confirm("ok");
                    }catch(Exception e){result.cancel();}
                    return true;
                }
                if ("uq-backup:save".equals(message)) {
                    if(url==null||!OfflineDownloads.isWebsite(Uri.parse(url))||value==null||value.length()>2000000){result.cancel();return true;}
                    try{
                        org.json.JSONObject json=new org.json.JSONObject(value);
                        if(!"UltraQuran".equals(json.optString("app"))){result.cancel();return true;}
                        pendingBackup=value;
                        Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json")
                            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,"UltraQuran-Backup.json");
                        startActivityForResult(save,REQ_BACKUP_SAVE);result.confirm("ok");
                    }catch(Exception e){pendingBackup=null;result.cancel();}
                    return true;
                }
                if(message!=null&&message.startsWith("uq-card:")){
                    if(url==null||!OfflineDownloads.isWebsite(Uri.parse(url))||value==null||value.length()>7000000){result.cancel();return true;}
                    try{
                        byte[] png=Base64.decode(value,Base64.DEFAULT);
                        if(png.length<8||png[0]!=(byte)137||png[1]!=80||png[2]!=78||png[3]!=71){result.cancel();return true;}
                        File folder=new File(getCacheDir(),"royal-cards");folder.mkdirs();
                        File file=File.createTempFile("ayah-", ".png", folder);
                        try(FileOutputStream out=new FileOutputStream(file)){out.write(png);}
                        String action=message.substring("uq-card:".length());
                        if("save".equals(action)){
                            pendingCard=file;
                            Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("image/png").addCategory(Intent.CATEGORY_OPENABLE)
                                .putExtra(Intent.EXTRA_TITLE,"UltraQuran-Ayah.png");
                            startActivityForResult(save,REQ_CARD_SAVE);
                        }else if("share".equals(action)){
                            Uri card=Uri.parse("content://"+getPackageName()+".royalcard/"+file.getName());
                            Intent share=new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM,card)
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            share.setClipData(ClipData.newUri(getContentResolver(),"Ayah",card));
                            startActivity(Intent.createChooser(share,"مشاركة بطاقة الآية"));
                        }else{file.delete();result.cancel();return true;}
                        result.confirm("ok");
                    }catch(Exception e){result.cancel();}
                    return true;
                }
                String prefix = "uq-offline:";
                if (message == null || !message.startsWith(prefix)) return false;
                // Unlike JavaScript interfaces, prompts identify the calling origin even inside a frame.
                if (url == null || !OfflineDownloads.isWebsite(Uri.parse(url)) || value == null || value.length() > 800000) {
                    result.cancel();
                    return true;
                }
                result.confirm(downloads.handle(message.substring(prefix.length()), value));
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    if(!validMicRequest(request)){request.deny();return;}
                    if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED){
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});return;
                    }
                    if(pendingMic!=null){request.deny();return;}
                    pendingMic=request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},REQ_RECORD_AUDIO);
                });
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if(pendingMic==request)pendingMic=null;
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocation()) { callback.invoke(origin, true, false); return; }
                geoOrigin = origin; geoCallback = callback;
                requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, REQ_LOCATION);
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullView != null) { callback.onCustomViewHidden(); return; }
                fullView = view; fullCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            }

            @Override
            public void onHideCustomView() { exitFullscreen(); }
        });

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
        }

        if (state != null) web.restoreState(state);
        else web.loadUrl(urlFor(getIntent()));
        // Alarm refresh can involve many system calls: do not block WebView's first frame.
        new Thread(() -> {
            AdhanScheduler.reschedule(getApplicationContext());
            ReminderScheduler.restore(getApplicationContext(), false);
        }, "uq-alarms").start();
    }

    private String urlFor(Intent intent) {
        if (intent != null) {
            Uri data = intent.getData();
            if (data != null && HOST.equals(data.getHost())) return data.toString();
            String route = intent.getStringExtra("route");
            if (route != null) return HOME + route;
        }
        return HOME;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String route = intent.getStringExtra("route");
        if (route != null) web.evaluateJavascript("location.hash=" + Bridge.quote(route.replace("#", "").isEmpty() ? "#/" : route), null);
        else if (intent.getData() != null) web.loadUrl(urlFor(intent));
    }

    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode==REQ_VOICE_SEARCH){
            if(web==null)return;
            String url=web.getUrl();
            if(url==null||!OfflineDownloads.isWebsite(Uri.parse(url)))return;
            String text="";
            if(resultCode==RESULT_OK&&data!=null){
                java.util.ArrayList<String> results=data.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
                if(results!=null)for(String value:results){if(value!=null&&!value.trim().isEmpty()){text=value.trim();break;}}
            }
            text=text.substring(0,Math.min(160,text.length()));
            String error=text.isEmpty()?"empty-or-cancelled":"";
            web.evaluateJavascript("window.__uqVoiceResult&&window.__uqVoiceResult("+Bridge.quote(text)+","+Bridge.quote(error)+")",null);
            return;
        }
        if(requestCode==REQ_BACKUP_IMPORT){
            ValueCallback<Uri[]> cb=fileCallback;fileCallback=null;
            if(cb!=null)cb.onReceiveValue(resultCode==RESULT_OK&&data!=null&&data.getData()!=null?new Uri[]{data.getData()}:null);
            return;
        }
        if(requestCode==REQ_BACKUP_SAVE){
            String raw=pendingBackup;pendingBackup=null;
            if(raw!=null&&resultCode==RESULT_OK&&data!=null&&data.getData()!=null){
                try(OutputStream out=getContentResolver().openOutputStream(data.getData())){
                    if(out==null)throw new java.io.IOException("No output");
                    out.write(raw.getBytes(StandardCharsets.UTF_8));
                    android.widget.Toast.makeText(this,"تم حفظ النسخة الاحتياطية",android.widget.Toast.LENGTH_SHORT).show();
                }catch(Exception e){android.widget.Toast.makeText(this,"تعذر حفظ النسخة",android.widget.Toast.LENGTH_SHORT).show();}
            }
            return;
        }
        if(requestCode!=REQ_CARD_SAVE||pendingCard==null)return;
        File source=pendingCard;pendingCard=null;
        if(resultCode==RESULT_OK&&data!=null&&data.getData()!=null){
            try(java.io.InputStream in=new java.io.FileInputStream(source); OutputStream out=getContentResolver().openOutputStream(data.getData())){
                if(out==null)throw new java.io.IOException("No output");
                byte[] bytes=new byte[32768];int n;while((n=in.read(bytes))!=-1)out.write(bytes,0,n);
                android.widget.Toast.makeText(this,"تم حفظ البطاقة",android.widget.Toast.LENGTH_SHORT).show();
            }catch(Exception e){android.widget.Toast.makeText(this,"تعذر حفظ البطاقة",android.widget.Toast.LENGTH_SHORT).show();}
        }
        source.delete();
    }
    private boolean validMicRequest(PermissionRequest request) {
        if(web==null||request==null||web.getUrl()==null)return false;
        Uri u=Uri.parse(web.getUrl()), origin=request.getOrigin();
        String[] resources=request.getResources();
        return OfflineDownloads.isWebsite(u) && "/practice".equals(u.getFragment()==null?"":u.getFragment())
            && "https".equals(origin.getScheme()) && HOST.equals(origin.getHost())
            && (origin.getPort()==-1||origin.getPort()==443)
            && resources.length==1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0]);
    }
    private boolean hasLocation() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if(code==REQ_RECORD_AUDIO){
            super.onRequestPermissionsResult(code,perms,results);
            PermissionRequest request=pendingMic;pendingMic=null;
            if(request!=null){
                if(validMicRequest(request)&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else request.deny();
            }
            return;
        }
        if (code == REQ_LOCATION && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocation(), false);
            geoCallback = null;
        }
    }

    private void exitFullscreen() {
        if (fullView == null) return;
        root.removeView(fullView);
        fullView = null;
        web.setVisibility(View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        if (fullCallback != null) { fullCallback.onCustomViewHidden(); fullCallback = null; }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (fullView != null && Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            try {
                enterPictureInPictureMode(new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9))
                    .build());
            } catch (Exception ignored) { }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration config) {
        super.onPictureInPictureModeChanged(inPip,config);
        if(inPip){getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);}
        else if(fullView!=null){getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);}
    }

    static void openVerifiedApk(){
        MainActivity a=current.get();if(a==null)return;
        a.runOnUiThread(()->{
            try {
                Uri uri=Uri.parse("https://raw.githubusercontent.com/K3bOra/UltraQuran/main/docs/app/UltraQuran.apk");
                Intent open=new Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE);
                a.startActivity(open);
            }catch(Exception ignored){}
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (fullView != null) { exitFullscreen(); return; }
        if (web.canGoBack()) { web.goBack(); return; }
        moveTaskToBack(true); // keep audio playing in the background
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        if(pendingMic!=null){pendingMic.deny();pendingMic=null;}
        if(fileCallback!=null){fileCallback.onReceiveValue(null);fileCallback=null;}
        pendingBackup=null;
        if (current.get() == this) current = new WeakReference<>(null);
        super.onDestroy();
    }

    /** Runs a JS command in the page (used by the playback notification buttons). */
    static void command(String cmd) {
        MainActivity a = current.get();
        if (a == null || a.web == null) return;
        a.runOnUiThread(() -> a.web.evaluateJavascript("window.__nativeCmd&&window.__nativeCmd(" + Bridge.quote(cmd) + ")", null));
    }

    /** Keeps the screen awake while reading the Mushaf. */
    static void setKeepScreenOn(boolean on) {
        MainActivity a = current.get();
        if (a == null) return;
        a.runOnUiThread(() -> {
            try {
                if (on) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else if (a.fullView == null) a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } catch (Exception ignored) { }
        });
    }

    /** Syncs Android status/navigation bar colors with the active web theme. */
    static void setSystemBarColor(String hex, boolean lightBar) {
        MainActivity a = current.get();
        if (a == null) return;
        a.runOnUiThread(() -> {
            try {
                if(!"#0b0e10".equalsIgnoreCase(hex)&&!"#082423".equalsIgnoreCase(hex)&&!"#efe5cf".equalsIgnoreCase(hex))return;
                int c = Color.parseColor(hex);
                a.getWindow().setStatusBarColor(c);
                a.getWindow().setNavigationBarColor(c);
                if (a.root != null) a.root.setBackgroundColor(c);
                if (a.web != null) a.web.setBackgroundColor(c);
                int vis = a.getWindow().getDecorView().getSystemUiVisibility();
                if (Build.VERSION.SDK_INT >= 23) {
                    if (lightBar) vis |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    else vis &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if(Build.VERSION.SDK_INT>=26){if(lightBar)vis|=View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;else vis&=~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;}
                    a.getWindow().getDecorView().setSystemUiVisibility(vis);
                }
            } catch (Exception ignored) { }
        });
    }
}
