package org.rd01.copilot;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Full-screen offline cockpit. Only the data channel uses the configured
 * station. Hold the top-left corner or open Link → Settings for setup. */
public final class CopilotActivity extends Activity {
    static final String DEFAULT_ADDRESS = "10.42.0.1:8760";
    private final Handler ui = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private FrameLayout frame;
    private WebView web;
    private BridgeVideo video;
    private BridgeBoxes boxes;
    private volatile String boxMode = "bridge";
    private volatile boolean wantBoxes, boxLabels = true;
    private Voice voice;
    private final CabinLight cabinLight = new CabinLight(ui);
    private TripLocation gps;
    private PhoneGps phoneGps;
    private android.widget.ScrollView setup;
    private TextView status, starting;
    private EditText address, token;
    private boolean shown, failed, loaded, reconnecting;
    private final StartupRetry startup = new StartupRetry();
    private final Runnable retry = this::load;
    // Watch only the installed document. The UI owns all network retries.
    private final Runnable giveUp = () -> { if (!loaded) unreachable(); };
    private String currentLoad;

    /** Accepts host or host:port made of letters, digits, dots and dashes. Returns null if it is anything else. */
    static String cleanAddress(String text) {
        String t = text == null ? "" : text.trim().toLowerCase();
        return t.matches("[a-z0-9.-]{1,80}(:[0-9]{1,5})?") ? t : null;
    }
    private String origin() { return "http://" + prefs.getString("address", DEFAULT_ADDRESS); }
    private boolean ours(Uri u) { return u != null && u.toString().startsWith(origin() + "/"); }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("copilot", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        frame = new FrameLayout(this); frame.setBackgroundColor(0xff04111d); setContentView(frame);
        if (softwareDisplay()) frame.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> {
            if (web != null && (r-l != or-ol || b-t != ob-ot)) fitSoftwareDisplay(web);
        });
        gps = new TripLocation(this);
        phoneGps = new PhoneGps(this);
        starting = new TextView(this);
        starting.setText("RD01     ·     Starting Co-pilot…");
        starting.setTextColor(Color.rgb(138,222,255)); starting.setTextSize(22);
        starting.setGravity(Gravity.CENTER);
        frame.addView(starting, new FrameLayout.LayoutParams(-1,-1));
        video = new BridgeVideo(frame);
        boxes = new BridgeBoxes(frame, video);
        voice = new Voice(this, () -> web); buildSetup(); createWeb();
        // Hidden way into setup: hold the top-left corner.
        View corner = new View(this);
        corner.setOnLongClickListener(v -> { showSetup("Setup"); return true; });
        frame.addView(corner, new FrameLayout.LayoutParams(dp(56), dp(40), Gravity.TOP | Gravity.START));
    }
    private android.graphics.drawable.GradientDrawable panel(int fill, int edge) {
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(fill); bg.setStroke(dp(1), edge); bg.setCornerRadius(dp(9)); return bg;
    }
    private Button button(String label, View.OnClickListener action) {
        Button b = new Button(this); b.setText(label); b.setAllCaps(false); b.setOnClickListener(action);
        b.setTextSize(16); b.setTextColor(0xffffefd9);
        b.setBackground(panel(0xff0d263a, 0xff548ba9)); b.setMinHeight(dp(54));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
        p.setMargins(dp(5), dp(6), dp(5), dp(6)); b.setLayoutParams(p);
        return b;
    }
    private EditText field(String hint, int type) {
        EditText e = new EditText(this); e.setHint(hint); e.setSingleLine(true); e.setInputType(type);
        e.setTextColor(Color.WHITE); e.setHintTextColor(0xffa8c6dc);
        e.setBackground(panel(0xff05131e, 0xff426682)); e.setPadding(dp(18), dp(14), dp(18), dp(14)); return e;
    }
    private TextView heading(String text) {
        TextView v = new TextView(this); v.setText(text); v.setTextSize(14);
        v.setLetterSpacing(.13f); v.setTextColor(0xff89dfff); v.setPadding(dp(5),dp(17),0,dp(8)); return v;
    }
    private void buildSetup() {
        setup = new android.widget.ScrollView(this);
        setup.setFillViewport(true); setup.setVisibility(View.GONE);
        setup.setBackgroundColor(0xff040f1a);
        LinearLayout stack = new LinearLayout(this);
        stack.setGravity(Gravity.CENTER_VERTICAL); stack.setOrientation(LinearLayout.VERTICAL);
        int margin = Math.min(dp(140), getResources().getDisplayMetrics().widthPixels / 14);
        stack.setPadding(margin, dp(16), margin, dp(22));
        setup.addView(stack, new FrameLayout.LayoutParams(-1, -2));
        TextView title = heading("RD01    /    VOICE & CONNECTION    ·    0.20.0");
        title.setTextColor(0xffffefd9); title.setTextSize(21);
        status = new TextView(this); status.setTextColor(0xffffc35b); status.setTextSize(17);
        status.setPadding(dp(5), dp(4), 0, dp(12));
        address = field("Droid address, for example " + DEFAULT_ADDRESS, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        token = field("Pairing token (leave empty to keep the saved one)", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        LinearLayout row = new LinearLayout(this); row.setGravity(Gravity.CENTER);
        row.addView(button("Save and connect", v -> save()));
        // Reload the installed cockpit without editing the saved pairing.
        row.addView(button("Reload", v -> {
            hideKeyboard(); setup.setVisibility(View.GONE); immersive(); retryNow();
        }));

        row.addView(button("Tablet settings", v -> startActivity(new Intent(Settings.ACTION_SETTINGS))));
        row.addView(button("Close", v -> { hideKeyboard(); setup.setVisibility(View.GONE); immersive(); }));
        LinearLayout tools = new LinearLayout(this); tools.setGravity(Gravity.CENTER);
        Button connect = button("Connect to Droid", v -> connectDroid());
        connect.setTextColor(Color.rgb(0, 32, 40));
        connect.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(255,178,37)));
        Button style = button("Voice · " + voice.style(), v ->
            ((Button)v).setText("Voice · " + voice.nextStyle()));
        tools.addView(connect);
        tools.addView(style);
        tools.addView(button("Test voice", v -> voice.test()));
        stack.addView(title); stack.addView(status);
        stack.addView(tools, new LinearLayout.LayoutParams(-1, -2));
        stack.addView(heading("DROID ADDRESS"));
        stack.addView(address, new LinearLayout.LayoutParams(-1, -2));
        stack.addView(heading("PAIRING TOKEN"));
        stack.addView(token, new LinearLayout.LayoutParams(-1, -2));
        row.setPadding(0, dp(18), 0, dp(10));
        stack.addView(row, new LinearLayout.LayoutParams(-1, -2));
        frame.addView(setup, new FrameLayout.LayoutParams(-1, -1));
    }
    // Android owns the saved WPA2 key. The system panel refreshes the network
    // list and lets the driver select the saved network even with the Pi offline.
    private void connectDroid() {
        hideKeyboard();
        ui.removeCallbacks(retry); ui.removeCallbacks(giveUp);
        reconnecting = true;
        String action = android.os.Build.VERSION.SDK_INT >= 29
            ? Settings.Panel.ACTION_WIFI : Settings.ACTION_WIFI_SETTINGS;
        try { startActivity(new Intent(action)); }
        catch (android.content.ActivityNotFoundException e) {
            startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
        }
    }
    private void installConnectButton(WebView w) {
        // Keep the link and bridge controls usable if the live page loses the Pi.
        w.evaluateJavascript("for(const id of ['reconnect','reconnect-bridge']){"
            + "const b=document.getElementById(id);if(!b||b.dataset.rdConnect)continue;"
            + "b.dataset.rdConnect='1';b.textContent=id==='reconnect'?'CHOOSE WI-FI':'CONNECT TO DROID';"
            + "b.addEventListener('click',e=>{if(!e.isTrusted)return;"
            + "e.stopImmediatePropagation();e.preventDefault();location.href='rd01://connect';},true);}",null);
    }
    private void showSetup(String message) {
        status.setText(message);
        if (setup.getVisibility() != View.VISIBLE) { address.setText(prefs.getString("address", DEFAULT_ADDRESS)); token.setText(""); setup.setVisibility(View.VISIBLE); setup.bringToFront(); setup.scrollTo(0, 0); }
    }
    private void save() {
        String a = cleanAddress(address.getText().toString());
        if (a == null) { status.setText("That address is not valid. Use a name or number, like " + DEFAULT_ADDRESS); return; }
        SharedPreferences.Editor e = prefs.edit().putString("address", a);
        String t = token.getText().toString().trim();
        if (t.matches("[A-Za-z0-9._~-]{32,}")) e.putString("token", t);
        else if (!t.isEmpty()) { status.setText("That token is not valid."); return; }
        e.apply(); hideKeyboard(); setup.setVisibility(View.GONE); immersive(); retryNow();
    }
    private void hideKeyboard() {
        ((android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(frame.getWindowToken(), 0);
        address.clearFocus(); token.clearFocus();
    }
    // The system picker grants access to one user-selected document only.
    private static final int EXPORT = 601;
    private byte[] pendingFile;
    // Android shows its own consent dialog before any picture or video of the screen.
    private static final int CAPTURE = 602;
    private String pendingCapture;
    private void capture(String action) {
        if (!"idle".equals(ScreenCapture.state)) { startService(new Intent(this, ScreenCapture.class).setAction(action)); return; }
        if (ScreenCapture.FINISH.equals(action) || pendingCapture != null || !shown) return;
        android.media.projection.MediaProjectionManager m = getSystemService(android.media.projection.MediaProjectionManager.class);
        Intent ask = Build.VERSION.SDK_INT >= 34
            ? m.createScreenCaptureIntent(android.media.projection.MediaProjectionConfig.createConfigForDefaultDisplay())
            : m.createScreenCaptureIntent();
        pendingCapture = action;
        try { startActivityForResult(ask, CAPTURE); }
        catch (android.content.ActivityNotFoundException e) { pendingCapture = null; ScreenCapture.refused(); }
    }
    private void captureGranted(int result, Intent grant) {
        String action = pendingCapture;
        pendingCapture = null;
        if (result != RESULT_OK || grant == null || action == null) { ScreenCapture.refused(); return; }
        android.util.DisplayMetrics size = new android.util.DisplayMetrics();
        getWindowManager().getDefaultDisplay().getRealMetrics(size);
        try {
            startForegroundService(new Intent(this, ScreenCapture.class).setAction(action).putExtra("code", result).putExtra("grant", grant)
                .putExtra("width", size.widthPixels).putExtra("height", size.heightPixels).putExtra("dpi", size.densityDpi));
        } catch (RuntimeException e) { ScreenCapture.refused(); }
    }
    private void exportNotice(String message) {
        android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show();
    }
    // The module reports readiness before WebView finishes compositing its
    // first frame. Ignore messages from a previous navigation or renderer.
    private void ready(WebView source, String id) {
        if (failed || loaded || source != web || currentLoad == null || !currentLoad.equals(id)) return;
        startup.reset(); loaded = true; ui.removeCallbacks(giveUp);
        starting.setVisibility(View.GONE);
        setup.setVisibility(View.GONE); immersive();
        voice.prepare(); installConnectButton(source); notifyLocalLink();
    }
    private final ScanWindow discovery = new ScanWindow();
    private ConnectivityManager.NetworkCallback linkWatcher;
    private Network localNetwork;

    // Android can leave its default route on a different network. Observe the
    // local Wi-Fi lease, without requesting a switch, binding or reading SSIDs.
    private void watchLocalLink() {
        if (linkWatcher != null) return;
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null) return;
        ConnectivityManager.NetworkCallback watcher = new ConnectivityManager.NetworkCallback() {
            @Override public void onLinkPropertiesChanged(Network network, LinkProperties props) {
                if (this != linkWatcher) return;
                for (android.net.LinkAddress a : props.getLinkAddresses()) {
                    if (a.getAddress() instanceof java.net.Inet4Address &&
                            a.getAddress().getHostAddress().startsWith("10.42.0.")) {
                        if (!network.equals(localNetwork)) {
                            localNetwork = network;
                            notifyLocalLink();
                        }
                        return;
                    }
                }
                onLost(network);
            }
            @Override public void onLost(Network network) {
                if (this == linkWatcher && network.equals(localNetwork)) {
                    localNetwork = null;
                    notifyLocalLink();
                }
            }
        };
        try {
            cm.registerNetworkCallback(new NetworkRequest.Builder()
                    .addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), watcher, ui);
            linkWatcher = watcher;
        } catch (RuntimeException unavailable) {
            android.util.Log.w("RD01Boot", "Wi-Fi callback unavailable, using ordinary retries");
        }
    }
    private void notifyLocalLink() {
        if (!shown || !loaded || !origin().equals("http://" + DEFAULT_ADDRESS)) return;
        web.evaluateJavascript("window.rd01LocalLink?.(" + (localNetwork != null) + ")", null);
    }
    // Resume clears the previous page hint before subscribing again. Wi-Fi
    // may have changed while the OS panel or another app owned the screen.
    private void unwatchLocalLink() {
        ConnectivityManager.NetworkCallback old = linkWatcher;
        linkWatcher = null;
        localNetwork = null;
        if (old != null) try {
            getSystemService(ConnectivityManager.class).unregisterNetworkCallback(old);
        } catch (RuntimeException ignored) { /* In-flight callbacks are invalidated above. */ }
    }

    // A scan asks Android to reconsider its saved networks. Never read
    // nearby device identities, change priorities or disconnect Wi-Fi.
    @SuppressWarnings("deprecation")
    private void scanForDroid(boolean ask) {
        if (!shown || !loaded || !origin().equals("http://" + DEFAULT_ADDRESS)) return;
        String fine=android.Manifest.permission.ACCESS_FINE_LOCATION;
        if (checkSelfPermission(fine) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            if (ask) requestPermissions(new String[] {
                android.Manifest.permission.ACCESS_COARSE_LOCATION, fine}, 137);
            return;
        }
        long now = android.os.SystemClock.elapsedRealtime();
        if (localNetwork != null || !discovery.take(now)) return;
        try {
            android.net.wifi.WifiManager wifi = (android.net.wifi.WifiManager)
                    getApplicationContext().getSystemService(WIFI_SERVICE);
            if(wifi != null && wifi.isWifiEnabled()) wifi.startScan();
        } catch (SecurityException ignored) { /* The system Wi-Fi picker still works. */ }
    }
    private boolean lowPower;
    /** Dims this window only, never the tablet's own setting, and pauses the sensors that Sentry does not use. */
    private void lowPower(boolean on) {
        lowPower = on;
        WindowManager.LayoutParams look = getWindow().getAttributes();
        look.screenBrightness = on ? 0.04f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        getWindow().setAttributes(look);
        if (!shown) return;
        gps.shown(!on); phoneGps.shown(!on);
        if (on) { cabinLight.stop(); wantBoxes = false; video.stop(); boxes.stop(); } else cabinLight.start(this);
    }
    private final class Documents {
        @android.webkit.JavascriptInterface public void lowPower(boolean on) {
            ui.post(() -> { if (source == web) CopilotActivity.this.lowPower(on); });
        }
        @android.webkit.JavascriptInterface public int ambientLux() {
            return source == web ? cabinLight.lux() : -1;
        }
        @android.webkit.JavascriptInterface public void rescanLink(boolean ask) {
            ui.post(() -> { if (source==web) scanForDroid(ask); });
        }
        @android.webkit.JavascriptInterface public boolean scanAllowed() {
            return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }
        @android.webkit.JavascriptInterface public void commissioning(String line) {
            if (source==web && line!=null && line.length()<=340 && line.matches("[A-Za-z0-9 ._,+/-]+"))
                android.util.Log.i("RD01Bench",line);
        }
        private final WebView source = web;
        @android.webkit.JavascriptInterface public boolean softwareScreen() { return softwareDisplay(); }
        // A display choice belongs to the tablet and survives a change of station origin.
        @android.webkit.JavascriptInterface public String videoPreference() {
            return prefs.getString("bridgeVideo", "");
        }
        @android.webkit.JavascriptInterface public void rememberVideo(boolean useSurface) {
            prefs.edit().putString("bridgeVideo", useSurface ? "on" : "off").apply();
        }
        @android.webkit.JavascriptInterface public boolean pairedVideo(String pairing) {
            return pairing!=null && pairing.length()>=32 && pairing.equals(prefs.getString("token", ""));
        }
        @android.webkit.JavascriptInterface public String bridgeVideo(double x, double y, double w, double h, double clock) {
            long sentAt=android.os.SystemClock.elapsedRealtime();
            ui.post(() -> {
                if(source!=web || !shown || !loaded || failed || setup.getVisibility()==View.VISIBLE) return;
                long delay=android.os.SystemClock.elapsedRealtime()-sentAt;
                if(delay>650) return;
                video.update(origin(), prefs.getString("token",""), x,y,w,h, (long)clock+delay);
                if (wantBoxes) boxes.update(origin(), prefs.getString("token",""), x,y,w,h, boxLabels, boxMode);
            });
            return video.status();
        }

        @android.webkit.JavascriptInterface public long latestVideoSent() {
            return video.latestVideoSent();
        }
        /** arm, shot, record, stop or state. Always answers with the current state. */
        @android.webkit.JavascriptInterface public String capture(String what) {
            final String action = "arm".equals(what) ? ScreenCapture.ARM : "shot".equals(what) ? ScreenCapture.SHOT
                : "record".equals(what) ? ScreenCapture.RECORD : "stop".equals(what) ? ScreenCapture.FINISH : null;
            if (action != null) ui.post(() -> { if (source == web && loaded) CopilotActivity.this.capture(action); });
            return ScreenCapture.report();
        }
        @android.webkit.JavascriptInterface public void saveFrame(String name) {
            if(name==null || !name.matches("rd01-picture-[0-9TZ-]+[.]png"))return;
            ui.post(()->{
                if(source!=web || !shown || !loaded || pendingFile!=null)return;
                video.capture(data->{
                    if(data==null){exportNotice("Wait for a live frame and try again.");return;}
                    choose(name,data);
                });
            });
        }
        @android.webkit.JavascriptInterface public boolean videoStarting() { return video.starting(); }
        @android.webkit.JavascriptInterface public boolean videoLate() { return video.late(); }
        @android.webkit.JavascriptInterface public String videoCodec() { return video.codec(); }
        @android.webkit.JavascriptInterface public void stopVideo() {
            ui.post(() -> { if(source==web){video.stop();boxes.stop();} });
        }
        @android.webkit.JavascriptInterface public String colourSample(double x,double y,double w,double h) {
            return video.sample(x,y,w,h);
        }
        // The page asks Android to draw the detection boxes over the native picture and says
        // whether to label them. True while the droid's pushed results are arriving; until then,
        // and with a droid that has no such feed, the page keeps drawing its own.
        @android.webkit.JavascriptInterface public boolean bridgeBoxes(boolean labelled) {
            if(source!=web)return false;
            boxMode = "bridge"; boxLabels = labelled; wantBoxes = true; return boxes.live("bridge");
        }
        @android.webkit.JavascriptInterface public boolean sceneBoxes(boolean labelled, String mode) {
            if (source != web || !("road".equals(mode) || "all".equals(mode))) return false;
            boxMode = mode; boxLabels = labelled; wantBoxes = true; return boxes.live(mode);
        }
        @android.webkit.JavascriptInterface public void stopBoxes() {
            if(source!=web)return;
            wantBoxes = false;
            ui.post(() -> { if(source==web)boxes.stop(); });
        }
        // Called once a minute on the WebView bridge thread. No device IDs,
        // raw microphone, camera data, trip coordinates or network details.
        @android.webkit.JavascriptInterface public String performanceSample() {
            android.os.BatteryManager b=getSystemService(android.os.BatteryManager.class);
            android.os.PowerManager p=getSystemService(android.os.PowerManager.class);
            return new org.json.JSONArray()
                .put(android.os.SystemClock.elapsedRealtime())
                .put(android.os.Process.getElapsedCpuTime())
                .put(android.os.Debug.getNativeHeapAllocatedSize())
                .put(Runtime.getRuntime().totalMemory()-Runtime.getRuntime().freeMemory())
                .put(b.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY))
                .put(b.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CURRENT_NOW))
                .put(b.isCharging())
                .put(Build.VERSION.SDK_INT>=29?p.getCurrentThermalStatus():-1)
                .put(p.isPowerSaveMode()).toString();
        }
        @android.webkit.JavascriptInterface public void cockpitReady(String id) {
            ui.post(() -> ready(source, id));
        }
        @android.webkit.JavascriptInterface public void save(String name, String encoded) {
            if (name == null || encoded == null || encoded.length() > 8*1024*1024 ||
                !name.matches("rd01-log-[0-9TZ-]+[.]json")) {
                ui.post(() -> exportNotice("Cannot save this file."));
                return;
            }
            final byte[] data;
            try { data = android.util.Base64.decode(encoded, android.util.Base64.DEFAULT); }
            catch (IllegalArgumentException e) { ui.post(() -> exportNotice("File was not saved.")); return; }
            ui.post(() -> choose(name,data));
        }
        private void choose(String name,byte[] data) {
                if (source!=web || !shown || !loaded || web.getUrl()==null || !ours(Uri.parse(web.getUrl()))) return;
                if (pendingFile != null) { exportNotice("Finish saving the previous file first."); return; }
                Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(name.endsWith(".png") ? "image/png" : "application/json")
                    .putExtra(Intent.EXTRA_TITLE, name);
                pendingFile = data;
                try { startActivityForResult(picker, EXPORT); }
                catch (android.content.ActivityNotFoundException e) {
                    pendingFile = null; exportNotice("No document picker available.");
                }
        }
    }
    @Override protected void onActivityResult(int request, int result, Intent intent) {
        super.onActivityResult(request, result, intent);
        if (request == CAPTURE) { captureGranted(result, intent); return; }
        if (request != EXPORT) return;
        byte[] bytes = pendingFile;
        pendingFile = null;
        if (result != RESULT_OK) { exportNotice("Save cancelled."); return; }
        Uri target = intent == null ? null : intent.getData();
        if (bytes == null || target == null || !"content".equals(target.getScheme())) {
            exportNotice("File was not saved. Try again."); return;
        }
        new Thread(() -> {
            try (java.io.OutputStream stream = getContentResolver().openOutputStream(target, "wt")) {
                if (stream == null) throw new java.io.IOException();
                stream.write(bytes);
            } catch (java.io.IOException | RuntimeException e) {
                ui.post(() -> exportNotice("Save failed. Choose a different location.")); return;
            }
            ui.post(() -> exportNotice("File saved to the selected location."));
        }, "RD01 document export").start();
    }
    private static boolean softwareDisplay() {
        return "onn8Core".equals(Build.DEVICE) && Build.VERSION.SDK_INT == 36;
    }
    // Render one smaller software layer on the affected tablet. The camera
    // source stays at 720p. Android applies the inverse transform to touches.
    private void fitSoftwareDisplay(WebView view) {
        int width = frame.getWidth(), height = frame.getHeight();
        if (width <= 0 || height <= 0) return;
        int w = Math.min(width, 1280), h = Math.round((float)height * w / width);
        if (h <= 0) return;
        view.setPivotX(0); view.setPivotY(0);
        view.setScaleX((float)width / w); view.setScaleY((float)height / h);
        FrameLayout.LayoutParams p = (FrameLayout.LayoutParams)view.getLayoutParams();
        if (p.width == w && p.height == h) return;
        p.width = w; p.height = h;
        view.setLayoutParams(p);
    }
    private void createWeb() {
        web = new WebView(this); web.setBackgroundColor(Color.TRANSPARENT);
        // On the onn8Core Android 16 build, EGL fails to import WebView
        // shared images. Whole tiles flash white or black, even on a static map.
        // Keep this workaround on the affected WebView, including renderer restarts.
        if (softwareDisplay()) {
            web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
            float ratio = Math.min(1f, 1280f / Math.max(1, metrics.widthPixels));
            web.setInitialScale(Math.round(100 * metrics.density * ratio));
        }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);                 // droid sounds without a tap
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false); s.setCacheMode(WebSettings.LOAD_NO_CACHE); s.setSaveFormData(false);
        s.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Documents(), "RD01Documents");
        web.addJavascriptInterface(gps, "RD01Location");
        web.addJavascriptInterface(phoneGps, "RD01PhoneGps");
        web.addJavascriptInterface(voice, "RD01Voice");   // only the bundled page can access these bridges
        web.setWebViewClient(new WebViewClient() {
            // Keep the station origin for same-origin API requests and existing
            // storage. Never fetch the document or executable assets from it.
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(
                    WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String path=uri.getEncodedPath();
                if (v==web && voice!=null && ours(uri) && !request.isForMainFrame()
                        && "GET".equals(request.getMethod()) && path!=null && path.startsWith("/local-reply/")) {
                    android.webkit.WebResourceResponse wav=voice.takeReply(path);
                    if(wav!=null)return wav;
                }
                return CockpitAssets.resolve(getAssets(), ours(uri), request.isForMainFrame(),
                        request.getMethod(), uri.getEncodedPath());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { if (r.isForMainFrame() && r.hasGesture() && "rd01://connect".equals(r.getUrl().toString())
                        && v.getUrl()!=null && ours(Uri.parse(v.getUrl()))) {
                    connectDroid(); return true;
                }
                if (r.isForMainFrame() && r.hasGesture() && "rd01://fleet-duel".equals(r.getUrl().toString())
                        && v.getUrl()!=null && ours(Uri.parse(v.getUrl()))) {
                    Intent launch = getPackageManager().getLaunchIntentForPackage("space.fleetduel.scanner");
                    if (launch != null) {
                        try { startActivity(launch); return true; }
                        catch (android.content.ActivityNotFoundException | SecurityException ignored) { }
                    }
                    android.widget.Toast.makeText(CopilotActivity.this, "Fleet Duel is unavailable on this device.", android.widget.Toast.LENGTH_LONG).show();
                    return true;
                }
                if (r.isForMainFrame() && r.hasGesture() && "rd01://settings".equals(r.getUrl().toString())
                        && v.getUrl()!=null && ours(Uri.parse(v.getUrl()))) {
                    showSetup("Voice and connection settings"); return true;
                }
                return true; }
            @Override public void onPageFinished(WebView v, String url) {
                // "Finished" is also reported for a load that was cancelled or failed, so ask the page itself.
                if (failed || !ours(Uri.parse(url))) return;
                v.evaluateJavascript("document.documentElement.dataset.cockpitReady", title -> {
                    if (failed || title == null || !title.contains("ready")) return;
                    ready(v, Uri.parse(url).getQueryParameter("load"));
                });
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) unreachable(); }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, android.webkit.WebResourceResponse e) { if (r.isForMainFrame()) unreachable(); }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { frame.removeView(v); v.destroy(); createWeb(); load(); return true; }
        });
        frame.addView(web, 2, new FrameLayout.LayoutParams(-1, -1));
        if (softwareDisplay()) fitSoftwareDisplay(web);
    }
    /** Loads the installed page. The saved token is handed over in the address fragment, which the page reads and then clears. */
    private void retryNow() {
        startup.reset();
        load();
    }
    private void load() {
        wantBoxes=false; video.stop(); boxes.stop();
        ui.removeCallbacks(retry); ui.removeCallbacks(giveUp); failed = false; loaded = false;
        // A previous page may have had an open microphone. The next page restores
        // the saved choice only once it has loaded.
        voice.listen(false);
        starting.setVisibility(View.VISIBLE);
        ui.postDelayed(giveUp, 35000);
        String t = prefs.getString("token", "");
        // A fragment-only navigation does not rerun the module that applies
        // the new pairing or restarts voice after a Wi-Fi/settings change.
        currentLoad = Long.toString(android.os.SystemClock.uptimeMillis());
        web.loadUrl(origin() + "/station?load=" + currentLoad
                + (t.isEmpty() ? "" : "#token=" + t));
    }
    private void unreachable() {
        wantBoxes=false; video.stop(); boxes.stop();
        if (failed) return;
        failed = true; loaded = false; ui.removeCallbacks(giveUp); web.stopLoading(); web.loadUrl("about:blank");
        int delay = startup.delay(android.os.SystemClock.uptimeMillis());
        showSetup(delay > 4000
            ? "Standby · Retrying automatically. Tap Reload to try now."
            : "Cockpit could not start · Retrying the installed app.");
        ui.removeCallbacks(retry); if (shown) ui.postDelayed(retry, delay);
    }
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    @Override public void onWindowFocusChanged(boolean focus) { super.onWindowFocusChanged(focus); if (focus && setup.getVisibility() != View.VISIBLE) immersive(); }
    private boolean startTrips;
    private void startTripRecording() {
        if (shown) gps.record(true);
        else startTrips=true;
    }
    @Override protected void onResume() {
        super.onResume(); cabinLight.start(this); shown = true; web.onResume(); notifyLocalLink(); watchLocalLink(); gps.shown(true); phoneGps.shown(true); voice.shown(true); if (lowPower) lowPower(true);
        if (startTrips) {startTrips=false; gps.record(true);}
        if (reconnecting) {
            reconnecting = false;
            setup.setVisibility(View.GONE); immersive(); retryNow();
        } else if (failed || !loaded) retryNow();
    }
    @Override protected void onPause() { cabinLight.stop(); shown = false; unwatchLocalLink(); wantBoxes=false; video.stop(); boxes.stop(); gps.shown(false); phoneGps.shown(false); voice.shown(false); ui.removeCallbacks(retry); ui.removeCallbacks(giveUp); web.onPause(); super.onPause(); }
    @Override protected void onDestroy() { stopService(new Intent(this, ScreenCapture.class)); wantBoxes=false; video.stop(); boxes.stop(); voice.close(); phoneGps.destroy(); super.onDestroy(); }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if(code==137) { scanForDroid(false); return; }
        if (code == 73) {
            if(results.length>0 && results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED) phoneGps.record(true);
            else PhoneTripService.issue="Allow notifications for the stop control";
            return;
        }
        if (code == 72) { phoneGps.permissionResult(results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED); return; }
        if (code == 43) {
            if (results.length>0 && results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED) startTripRecording();
            else TripService.issue="Allow notifications to show the recording control";
            return;
        }
        if (code == 42) { gps.shown(shown); return; }
        voice.permissionResult(results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
    @Override public void onBackPressed() { /* a kiosk has nowhere to go back to */ }
}
