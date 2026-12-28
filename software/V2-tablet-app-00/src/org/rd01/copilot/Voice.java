package org.rd01.copilot;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.IOException;
import java.io.File;
import java.io.FileInputStream;
import android.webkit.WebResourceResponse;
import java.util.function.Supplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.android.RecognitionListener;
import org.vosk.android.SpeechService;
import org.vosk.android.StorageService;

/**
 * In-cabin voice, all on the tablet. Nothing is recorded or sent anywhere.
 *
 * Listening: while the page has voice switched on, the microphone is open and the offline recogniser
 * (Vosk) listens for the short phrase list below. Each phrase heard goes to the page with how sure
 * the recogniser is; the page decides what it means and presses its own buttons, so voice can do
 * nothing the screen cannot. The microphone is paused while the droid itself is making sound.
 *
 * Classic droid uses the local speech engine and cockpit audio effect. Natural styles play directly.
 */
final class Voice implements RecognitionListener {
    /** The commands. The page only acts on one that follows the droid's name (see app.mjs). */
    static final String[] COMMANDS = {
        "show me the vehicle", "show me the battery", "show me the tires", "show me the tire pressure",
        "show me the telemetry", "show me the diagnostics", "show me the last drive", "show me the brakes",
        "show vehicle", "open vehicle", "show vehicle diagnostics", "show vehicle overview",
        "vehicle diagnostics", "show telemetry", "show live data", "show steering",
        "show speed", "show vehicle telemetry", "show power", "show battery",
        "show batteries", "show battery levels", "show voltage", "show drive battery",
        "show service", "show tires", "show tire pressure", "show tire pressures",
        "show doors", "show brakes", "show driver", "show driver profile",
        "show driving habits", "show my driving", "show sight line", "show sightlines", "show camera view plan",
        "show camera coverage", "show reverse view plan", "show debrief", "show trip report",
        "show last drive", "show driving events", "show adapter", "show car link",
        "show vehicle connection", "run system check", "run a system check", "run diagnostics",
        "run startup", "show startup", "start diagnostics", "check systems",
        "run vehicle diagnostics", "next page", "next screen", "previous page",
        "previous screen", "close diagnostics", "skip startup", "skip check",
        "dismiss check", "show me", "show the problem", "show me the problem",
        "show the warning", "read the results", "read the report", "read this page",
        "what needs attention", "show trips", "show efficiency", "show saved places",
        "vehicle report", "battery report", "tire report", "steering report",
            "how is my driving", "can you see behind", "what changed on this trip", "arrival charge",
            "how much charge to get home", "parking summary",
            "morning report", "system check", "what about now",
        "how was my last trip", "why that route", "look left", "look right", "look ahead", "look forward", "look front",
        "look behind", "look back", "check the door", "door check", "what do you see", "what you see", "what can you see", "what time is it", "tell me the time", "watch status", "link history", "stop", "halt",
        "quiet", "sound off", "sound on", "we are parked", "parked", "we are driving", "driving",
        "desk mode", "parked mode", "driving mode", "sentry mode", "behavior status",
        "wake up", "go to sleep", "look around", "stop moving",
        "turn left thirty", "turn right thirty", "turn left forty five", "turn right forty five",
        "turn left ninety", "turn right ninety", "turn around",
        "show camera", "show bridge", "show head", "show health", "show diagnostics",
        "show link", "show car", "show play", "show vision", "where are you facing",
        "are you connected", "help", "what can you do", "repeat", "repeat that",
        "yes", "yes please", "no", "not now", "take me home", "go home", "take me to work", "go to work",
        "map first", "camera first", "when will we arrive", "how far to go", "open maps", "plan a trip",
        "enter destination", "find destination", "search destinations",
        "how long to get home", "how long to get to work", "cancel route", "stop navigation", "show chargers",
        "nearest charger", "navigate to the store", "navigate to the charger", "navigate to my regular stop",
        "show atlas", "show trip", "show route", "show maps", "show map", "battery level", "can i get home", "trip points", "where are we",
        "navigate home", "navigate to work", "end route", "start trivia", "true", "false", "pause trivia", "resume trivia", "end trivia",
        // the game (game.mjs)
        "start game", "play a game", "space game", "blockade breaker", "traffic game", "car hunt", "end game", "game over",
        "lock on", "fire", "break left", "break right", "status", "next target", "follow it", "stop following",
        "shields front", "shields back", "power to guns", "power to shields", "power to engines",
        "repair", "repair the guns", "repair the shields", "repair the engines", "repair the jump drive", "punch it"};
    // Spoken forms of the regional destinations. Recognize only complete, addressed commands.
    static final String[] PLACES = {
        "riverside", "los angeles", "big bear lake", "santa monica", "huntington beach",
        "newport beach", "san bernardino", "long beach", "san diego", "anaheim",
        "pasadena", "hollywood", "burbank", "glendale", "santa clarita",
        "thousand oaks", "malibu", "venice beach", "l a x", "manhattan beach",
        "redondo beach", "torrance", "san pedro", "seal beach", "laguna beach",
        "dana point", "san clemente", "oceanside", "carlsbad", "encinitas",
        "la jolla", "irvine", "costa mesa", "santa ana", "orange",
        "fullerton", "brea", "yorba linda", "whittier", "pomona",
        "claremont", "ontario", "rancho cucamonga", "fontana", "corona",
        "east vale", "ha rupa valley", "la sierra", "arlington", "u c riverside",
        "march field", "moreno valley", "redlands", "yucaipa", "beaumont",
        "banning", "highland", "running springs", "lake arrowhead", "crestline",
        "big bear city", "victorville", "hesperia", "perris", "lake elsinore",
        "temecula", "murrieta", "hemet", "escondido", "chula vista",
        "big bear", "l a"};
    static final String[] VEHICLES = {"car", "truck", "bus"};
    static final String[] COLOURS = {"red", "orange", "yellow", "green", "blue", "white", "silver", "black"};
    /** The droid's names: "droid", "RD" and "RD01" (the model knows these as "r d" and "r d zero one"). */
    static final String[] NAMES = {"droid", "r d", "r d zero one", "r d oh one"};
    /** Every phrase the recogniser can return: each command alone, each name alone, and name + command.
     *  Anything else comes back as "[unk]". */
    static String phrases() {
        JSONArray list = new JSONArray();
        java.util.List<String> all = new java.util.ArrayList<>(java.util.Arrays.asList(COMMANDS));
        java.util.Collections.addAll(all, "what changed", "what did you see", "show discoveries", "discovery status",
                "show road objects", "show all objects", "do you see anyone", "do you see a bike", "do you see a pedestrian",
                "do you see my backpack", "do you see my phone", "where is my phone", "where is my backpack");
        for (String label : SceneWords.LABELS) {
            String article = label.equals("skis") || label.equals("scissors") || label.equals("broccoli") ? "" :
                    "aeiou".indexOf(label.charAt(0)) >= 0 ? "an " : "a ";
            all.add("do you see " + article + label);
            all.add("where is the " + label);
        }
        for (String v : VEHICLES) { all.add("target the " + v); for (String c : COLOURS) all.add("target the " + c + " " + v); }
        java.util.Collections.addAll(all, "guided entry", "enter address", "correct", "correction", "start over", "try again", "skip", "skip zip", "no zip", "confirm", "start route", "one", "two", "three", "four", "first", "second", "third", "fourth", "next", "back to map", "back to maps", "back to bridge", "return to bridge", "cancel destination", "cancel");
        for (String place : PLACES) all.add("preview from " + place);
        for (String place : PLACES) { all.add("navigate to " + place); all.add("find " + place); }
        for (String c : all) list.put(c);
        for (String n : NAMES) { list.put(n); for (String c : all) list.put(n + " " + c); }
        return list.put("[unk]").toString();
    }

    private final Activity activity;
    private final Supplier<WebView> web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Replies replies;
    private boolean speaking, closed;
    private long holdUntil = 0;
    private Model model;
    private Recognizer recognizer;
    private volatile boolean addressDialog;
    @JavascriptInterface public void addressMode(boolean on) { addressDialog = on; }
    private volatile SpeechService service;
    private int retryCount;
    private final Runnable retryMic = this::update;
    private String problem = null;
    private boolean wanted, visible = true, askedPermission;
    private int commandRequest;
    private long requestedAt;
    private final Runnable unpause = () -> {
        if (service == null || speaking || !wanted || !visible || closed) return;
        holdUntil = 0;
        service.setPause(false);
        if (commandRequest != 0) {
            android.util.Log.d("RD01Speech", "Command mic ready in "
                    + (android.os.SystemClock.uptimeMillis() - requestedAt) + " ms");
            send("ready", Integer.toString(commandRequest), 1);
            commandRequest = 0;
        }
    };

    Voice(Activity activity, Supplier<WebView> web) {
        this.activity = activity; this.web = web;
        replies = new Replies(activity, this::deliverReply, message -> {
            send("error", message, 0);
            Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
        }, active -> {
            speaking = active;
            if (service == null) return;
            if (active) service.setPause(true);
            else pauseFor(180);
        });
    }

    // Let the cockpit finish its first paint before loading the offline model.
    // The grammar constructor may block, particularly on the software emulator.
    private boolean preparing;
    void prepare() {
        if (closed || preparing || recognizer != null) return;
        preparing = true;
        StorageService.unpack(activity, "model-en-us", "model", m -> {
            if (closed) { m.close(); return; }
            new Thread(() -> {
                try {
                    Recognizer ready = new AddressRecognizer(m, () -> addressDialog);
                    ready.setWords(true);
                    // Vosk short endpoint. Retain final results and word confidence.
                    ready.setEndpointerMode(1);
                    ui.post(() -> {
                        if (closed) { ready.close(); m.close(); return; }
                        model = m; recognizer = ready; preparing = false;
                        update();
                    });
                } catch (IOException | RuntimeException e) {
                    m.close();
                    ui.post(() -> preparationFailed("Voice could not start"));
                }
            }, "RD01 speech grammar").start();
        }, e -> ui.post(() -> preparationFailed("Voice model unavailable")));
    }
    private void preparationFailed(String message) {
        preparing = false;
        if (!closed) { problem = message; send("error", message, 0); }
    }

    String style() { return replies.style(); }
    String nextStyle() { return replies.next(); }
    void test() { replies.say("Hi, I’m ready. How does this voice sound?"); }

    // ---- called by the page -------------------------------------------------------------
    /** Switches listening on or off. The page remembers the driver's choice. */
    @JavascriptInterface public void listen(boolean on) { ui.post(() -> {
        if (closed) return;
        ui.removeCallbacks(retryMic);
        wanted = on; askedPermission = false; retryCount = 0; update();
    }); }
    /** Pauses the microphone while the droid makes a sound, so it does not hear itself. */
    @JavascriptInterface public void hold(int ms) {
        ui.post(() -> pauseFor(ms));
    }
    private void pauseFor(int ms) {
        if (service == null) return;
        long until = android.os.SystemClock.uptimeMillis() + Math.min(Math.max(ms, 0), 15000);
        if (until <= holdUntil) return;
        holdUntil = until;
        service.setPause(true);
        ui.removeCallbacks(unpause);
        ui.postAtTime(unpause, until);
    }
    /** Replace the old playback hold only after the page cuts its reply audio.
     * Reset on the recognition thread and acknowledge when capture resumes. */
    @JavascriptInterface public void openCommand(int request, int guardMs) {
        ui.post(() -> {
            if (service == null || !wanted || !visible || closed || request <= 0) return;
            requestedAt = android.os.SystemClock.uptimeMillis();
            boolean cutting = speaking || holdUntil > requestedAt;
            replies.cancel();
            commandRequest = request;
            ui.removeCallbacks(unpause);
            holdUntil = 0;
            service.reset();
            if (cutting || guardMs > 0) pauseFor(Math.max(100, guardMs));
            else unpause.run();
        });
    }
    @JavascriptInterface public void cancelReply() { ui.post(replies::cancel); }
    @JavascriptInterface public void say(String text) {
        ui.post(() -> { if (visible) replies.say(text); });
    }
    @JavascriptInterface public String state() { return problem != null ? problem : recognizer == null ? "loading" : service != null ? "listening" : "off"; }

    // ---- activity hooks -------------------------------------------------------------------
    void shown(boolean on) {
        visible = on;
        ui.removeCallbacks(retryMic);
        if (!on) replies.cancel();
        else retryCount = 0;
        update();
    }
    void permissionResult(boolean granted) {
        if (!granted) { wanted = false; send("error", "Voice needs the microphone. Allow it in the tablet's app settings.", 0); send("off", "", 0); }
        update();
    }
    void close() { closed = true; ui.removeCallbacks(retryMic); stopListening(); replies.close(); if (recognizer != null) recognizer.close(); if (model != null) model.close(); }

    /** Starts or stops the microphone to match what the driver wants and what the app can do. */
    private void update() {
        boolean should = !closed && wanted && visible && recognizer != null;
        if (!should) { if (stopListening()) send("off", "", 0); return; }
        if (service != null) return;
        if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            if (!askedPermission) { askedPermission = true; activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1); }
            return;
        }
        try {
            recognizer.reset();
            service = new SpeechService(recognizer, 16000f);
            if (!service.startListening(this)) { microphoneError(); return; }
            if (speaking) service.setPause(true);
            send("listening", "", 0);
        } catch (IOException | IllegalStateException e) { microphoneError(); }
    }
    private void microphoneError() {
        stopListening();
        if (closed || !wanted || !visible) return;
        // Another app or an audio route change can temporarily own the recorder.
        // Never turn that into an explicit mute or retry a denied permission.
        ui.removeCallbacks(retryMic);
        if (retryCount++ < 4 && activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            send("restarting", "", 0);
            ui.postDelayed(retryMic, 250L << retryCount);
        } else {
            send("error", "Microphone unavailable. Tap to retry.", 0);
            send("off", "", 0);
        }
    }
    private boolean stopListening() {
        if (service == null) return false;
        ui.removeCallbacks(unpause); holdUntil = 0; commandRequest = 0;
        service.cancel(); service.shutdown(); service = null; return true;
    }
    // Only a synthesized reply is readable, and only once from the local page.
    // Avoid a second PCM-sized buffer, Base64 and a large evaluateJavascript call.
    private final Object audioLock = new Object();
    private String offered;
    private void deliverReply(String id) {
        WebView w=web.get();
        if (!visible || w==null) { replies.classicResult(id,"cancelled"); return; }
        synchronized (audioLock) { offered=id; }
        w.evaluateJavascript("(()=>{if(!window.rd01VoiceAudio)return false;"
                +"window.rd01VoiceAudio(null,'"+id+"');return true;})()", ok->{
            if (!"true".equals(ok)) replies.classicResult(id,"unavailable");
        });
    }
    WebResourceResponse takeReply(String path) {
        synchronized (audioLock) {
            if (offered==null || !path.equals("/local-reply/"+offered)) return null;
            File file=new File(activity.getCacheDir(),offered+".wav");
            offered=null;
            try {
                return new WebResourceResponse("audio/wav",null,200,"OK",
                    java.util.Collections.singletonMap("Cache-Control","no-store"),new FileInputStream(file));
            } catch (IOException missing) { return null; }
            finally { file.delete(); }
        }
    }
    @JavascriptInterface public void classicResult(String id, String result) {
        if (id != null) ui.post(() -> replies.classicResult(id, result));
    }

    // ---- recogniser callbacks (main thread) ---------------------------------------------
    @Override public void onResult(String hypothesis) {
        try {
            JSONObject r = new JSONObject(hypothesis);
            String text = r.optString("text", "").trim();
            if (text.isEmpty() || text.contains("[unk]") || speaking || holdUntil != 0 ||
                    service == null || !wanted || !visible) return;
            boolean address = r.optBoolean("address");
            JSONArray words = r.optJSONArray("result");
            double[] scores = new double[words == null ? 0 : words.length()];
            double sure = 1;
            for (int i = 0; i < scores.length; i++) {
                scores[i] = words.getJSONObject(i).optDouble("conf", 0);
                sure = Math.min(sure, scores[i]);
            }
            String scene = address ? null : SceneQuestion.recover(text, scores);
            if (scene != null) {
                // Never pass a relaxed score through to a different action.
                android.util.Log.d("RD01Speech", "Scene question " +
                    (scene.equals(SceneQuestion.QUERY) ? "standalone" : "addressed") +
                    (sure < .8 ? " recovered" : ""));
                send("scene", scene, sure);
            } else {
                android.util.Log.d("RD01Speech", sure < .8 ? "Low confidence" :
                        java.util.Arrays.asList(NAMES).contains(text) ? "Wake only" : "Recognized phrase");
                send(address ? "address" : "heard", text, sure);
            }
        } catch (JSONException ignored) { }
    }
    @Override public void onFinalResult(String hypothesis) { }
    @Override public void onPartialResult(String hypothesis) { retryCount = 0; }
    @Override public void onError(Exception e) { microphoneError(); }
    @Override public void onTimeout() { }

    private void send(String type, String text, double sure) {
        WebView w = web.get(); if (w == null) return;
        try {
            String event = new JSONObject().put("type", type).put("text", text).put("sure", sure).toString();
            w.evaluateJavascript("window.rd01Voice&&window.rd01Voice(" + event + ")", null);
        } catch (JSONException ignored) { }
    }
}
