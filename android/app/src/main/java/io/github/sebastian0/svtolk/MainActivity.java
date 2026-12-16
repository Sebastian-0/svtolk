package io.github.sebastian0.svtolk;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Shows the TV app that the server serves at /tv/, after asking for the server's address once. */
public class MainActivity extends Activity {
    private static final String SETUP_PAGE = "file:///android_asset/setup.html";
    private static final String PREFS = "svtolk";
    private static final String SERVER = "server";
    /** The web app is built for this Chromium version or newer. */
    private static final int MIN_WEBVIEW_MAJOR = 94;
    private static final int DEFAULT_PORT = 8000;
    /** The TV's network can come up a few seconds after the app opens. */
    private static final int LOAD_RETRIES = 3;
    private static final long RETRY_AFTER_MS = 3000;

    /** Remote keys passed on to the web app as the key names it listens for. */
    private static final Map<Integer, String> KEYS = new HashMap<>();

    static {
        KEYS.put(KeyEvent.KEYCODE_DPAD_UP, "ArrowUp");
        KEYS.put(KeyEvent.KEYCODE_DPAD_DOWN, "ArrowDown");
        KEYS.put(KeyEvent.KEYCODE_DPAD_LEFT, "ArrowLeft");
        KEYS.put(KeyEvent.KEYCODE_DPAD_RIGHT, "ArrowRight");
        KEYS.put(KeyEvent.KEYCODE_DPAD_CENTER, "Enter");
        KEYS.put(KeyEvent.KEYCODE_ENTER, "Enter");
        KEYS.put(KeyEvent.KEYCODE_NUMPAD_ENTER, "Enter");
        KEYS.put(KeyEvent.KEYCODE_BACK, "Escape");
        KEYS.put(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, "MediaPlayPause");
        KEYS.put(KeyEvent.KEYCODE_MEDIA_PLAY, "MediaPlay");
        KEYS.put(KeyEvent.KEYCODE_MEDIA_PAUSE, "MediaPause");
        KEYS.put(KeyEvent.KEYCODE_MEDIA_STOP, "MediaStop");
        KEYS.put(KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, "MediaFastForward");
        KEYS.put(KeyEvent.KEYCODE_MEDIA_REWIND, "MediaRewind");
        KEYS.put(KeyEvent.KEYCODE_PROG_YELLOW, "ColorF2Yellow");
        KEYS.put(KeyEvent.KEYCODE_MENU, "ContextMenu");
    }

    /**
     * Keeps the screen awake only while a video plays, checked on a timer since a video closed mid-play is gone before its pause event.
     * Opens the keyboard for text fields, which the WebView only does when they are touched.
     */
    private static final String PAGE_SCRIPT =
            "(function(){if(window.__svtolk)return;window.__svtolk=true;"
                    + "function check(){var playing=false,videos=document.getElementsByTagName('video');"
                    + "for(var i=0;i<videos.length;i++){if(!videos[i].paused&&!videos[i].ended)playing=true;}"
                    + "SvtolkAndroid.keepScreenOn(playing);}"
                    + "document.addEventListener('playing',check,true);setInterval(check,3000);"
                    + "document.addEventListener('focusin',function(e){var n=e.target&&e.target.tagName;"
                    + "if(n==='INPUT'||n==='TEXTAREA')SvtolkAndroid.showKeyboard();});})();";

    private static final String PAUSE_VIDEOS =
            "(function(){var v=document.getElementsByTagName('video');for(var i=0;i<v.length;i++)v[i].pause();})();";

    private WebView web;
    private SharedPreferences prefs;
    /** Whether the web app's page has loaded, so it is there to handle keys. */
    private boolean ready;
    private boolean loadFailed;
    private int retries;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        // The web app lays itself out 1920 pixels wide and expects to be scaled to the screen.
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "SvtolkAndroid");
        web.setWebViewClient(new Client());
        web.setBackgroundColor(0xff000000);
        setContentView(web);

        String server = prefs.getString(SERVER, "");
        int webViewMajor = webViewMajor(WebSettings.getDefaultUserAgent(this));
        if (webViewMajor > 0 && webViewMajor < MIN_WEBVIEW_MAJOR) {
            showSetup(server, "webview", String.valueOf(webViewMajor));
        } else if (server.isEmpty()) {
            showSetup("", null, null);
        } else {
            open(server);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    /** The WebView keeps playing videos when the app is left, so the sound would carry on behind the TV's home screen. */
    @Override
    protected void onPause() {
        web.evaluateJavascript(PAUSE_VIDEOS, null);
        web.onPause();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /** Otherwise the WebView moves its own focus with the arrows, Back closes the app, and some TVs keep media keys from it. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        String key = KEYS.get(event.getKeyCode());
        if (key == null || !ready || !onServerPage()) return super.dispatchKeyEvent(event);
        String type;
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            type = "keydown";
        } else if (event.getAction() == KeyEvent.ACTION_UP) {
            type = "keyup";
        } else {
            return true;
        }
        web.evaluateJavascript(
                "(function(){var t=document.activeElement||document.body;t.dispatchEvent(new KeyboardEvent('"
                        + type + "',{key:'" + key + "',bubbles:true,cancelable:true,repeat:"
                        + (event.getRepeatCount() > 0) + "}));})();",
                null);
        return true;
    }

    private void open(String server) {
        web.loadUrl(server + "/tv/");
    }

    private boolean onServerPage() {
        String url = web.getUrl();
        return url != null && !url.startsWith(SETUP_PAGE);
    }

    private void showSetup(String server, String problem, String detail) {
        Uri.Builder url = Uri.parse(SETUP_PAGE).buildUpon().appendQueryParameter("server", server);
        if (problem != null) url.appendQueryParameter("problem", problem);
        if (detail != null) url.appendQueryParameter("detail", detail);
        web.loadUrl(url.build().toString());
    }

    /** The WebView's Chromium major version from its user agent, or 0 when it doesn't say. */
    static int webViewMajor(String userAgent) {
        Matcher match = Pattern.compile("Chrome/(\\d+)").matcher(userAgent == null ? "" : userAgent);
        return match.find() ? Integer.parseInt(match.group(1)) : 0;
    }

    /** "192.168.1.20", "192.168.1.20:8765" or "http://192.168.1.20:8765/" as "http://host:port", or null. */
    static String normalizeServer(String input) {
        String value = input.trim();
        while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        if (value.isEmpty()) return null;
        if (!value.matches("(?i)^https?://.*")) value = "http://" + value;
        Uri uri = Uri.parse(value);
        String host = uri.getHost();
        if (host == null || host.isEmpty()) return null;
        int port = uri.getPort() == -1 ? DEFAULT_PORT : uri.getPort();
        return uri.getScheme().toLowerCase(Locale.ROOT) + "://" + host + ":" + port;
    }

    private class Client extends WebViewClient {
        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            ready = false;
            loadFailed = false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (loadFailed || !onServerPage()) return;
            ready = true;
            retries = 0;
            view.evaluateJavascript(PAGE_SCRIPT, null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame() || !onServerPage()) return;
            loadFailed = true;
            String server = prefs.getString(SERVER, "");
            if (retries < LOAD_RETRIES) {
                retries++;
                view.postDelayed(() -> open(server), RETRY_AFTER_MS);
            } else {
                showSetup(server, "unreachable", String.valueOf(error.getDescription()));
            }
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (!request.isForMainFrame() || !onServerPage()) return;
            loadFailed = true;
            showSetup(prefs.getString(SERVER, ""), "notApp", String.valueOf(response.getStatusCode()));
        }
    }

    /** What the setup page and the web app can ask of the TV. */
    private class Bridge {
        @JavascriptInterface
        public boolean connect(String address) {
            final String server = normalizeServer(address);
            if (server == null) return false;
            prefs.edit().putString(SERVER, server).apply();
            runOnUiThread(() -> {
                retries = 0;
                open(server);
            });
            return true;
        }

        @JavascriptInterface
        public void exit() {
            runOnUiThread(MainActivity.this::finish);
        }

        @JavascriptInterface
        public void keepScreenOn(final boolean on) {
            runOnUiThread(() -> {
                if (on) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void showKeyboard() {
            runOnUiThread(() -> {
                web.requestFocus();
                InputMethodManager keyboard = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (keyboard != null) keyboard.showSoftInput(web, InputMethodManager.SHOW_IMPLICIT);
            });
        }
    }
}
