package org.rd01.copilot;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import java.io.File;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Locale;
import java.util.Set;
import java.util.function.Consumer;

/** Single local speaker. A dead binder gets one fresh engine and one retry. */
final class Replies {
    private static final String TAG = "RD01Speech";
    private static final String[] STYLES = {"Natural", "Relaxed", "Brisk", "Classic droid"};
    private static final int CLASSIC = 3;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Activity activity;
    private final SharedPreferences prefs;
    private final Consumer<String> classic, error;
    private android.speech.tts.Voice original;
    private final ArrayList<android.speech.tts.Voice> speakers = new ArrayList<>();
    private final Consumer<Boolean> speaking;
    private TextToSpeech engine;
    private boolean ready, closed, retry, rendering;
    private int activeStyle;
    private int generation, serial, style;
    private String text, id;
    private File warmFile;
    private static final String WARM = "classic-warm";
    private final Runnable timeout = () -> failed("Speech service timed out");

    Replies(Activity a, Consumer<String> classic, Consumer<String> error, Consumer<Boolean> speaking) {
        this.activity = a; this.classic = classic; this.error = error; this.speaking = speaking;
        prefs = a.getSharedPreferences("copilot", Activity.MODE_PRIVATE);
        style = Math.floorMod(prefs.getInt("replyStyleV2", CLASSIC), STYLES.length);
        bind();
    }
    String style() { return STYLES[style]; }
    String next() {
        style = (style + 1) % STYLES.length;
        prefs.edit().putInt("replyStyleV2", style).apply();
        return style();
    }
    private void release() {
        generation++;
        ready = false;
        if (engine != null) { engine.shutdown(); engine = null; }
        discardWarmup();
    }
    // Load the selected local synthesizer before the first question. A warmup
    // never owns the mic, enters the WebView or completes a real request.
    private void warmClassic() {
        if (style != CLASSIC || engine.setVoice(original) != TextToSpeech.SUCCESS) return;
        engine.setPitch(.70f);
        engine.setSpeechRate(1.05f);
        warmFile = new File(activity.getCacheDir(), WARM + ".wav");
        if (engine.synthesizeToFile("Ready.", new Bundle(), warmFile, WARM) != TextToSpeech.SUCCESS)
            discardWarmup();
    }
    private void discardWarmup() {
        if (warmFile != null) {
            warmFile.delete();
            warmFile = null;
        }
    }
    private static boolean installed(android.speech.tts.Voice v) {
        return v != null && "en".equals(v.getLocale().getLanguage()) && !v.isNetworkConnectionRequired()
                && (v.getFeatures() == null || !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED));
    }
    private void bind() {
        release();
        int current = generation;
        engine = new TextToSpeech(activity, status -> main.post(() -> {
            if (closed || current != generation) return;
            if (status != TextToSpeech.SUCCESS) { failed("Speech engine unavailable"); return; }
            speakers.clear();
            Set<android.speech.tts.Voice> voices = engine.getVoices();
            if (voices != null) for (android.speech.tts.Voice v : voices) {
                if (installed(v)) speakers.add(v);
            }
            original = engine.getVoice();
            if (installed(original) && !speakers.contains(original)) speakers.add(original);
            speakers.sort(Comparator.comparingInt((android.speech.tts.Voice v) ->
                        Locale.US.equals(v.getLocale()) ? 0 : 1)
                    .thenComparing(Comparator.comparingInt(android.speech.tts.Voice::getQuality).reversed())
                    .thenComparingInt(v -> v.equals(original) ? 0 : 1)
                    .thenComparingInt(android.speech.tts.Voice::getLatency)
                    .thenComparing(android.speech.tts.Voice::getName));
            if (speakers.isEmpty()) {
                failed("Install an offline English voice in speech settings"); return;
            }
            // Match the offline engine and fallback ordering of the 0.11 voice.
            if (!installed(original)) original = speakers.stream()
                .min(Comparator.comparingInt((android.speech.tts.Voice v) -> Locale.US.equals(v.getLocale()) ? 0 : 1)
                    .thenComparing(android.speech.tts.Voice::getName)).orElse(speakers.get(0));
            engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                public void onStart(String key) { }
                public void onDone(String key) { main.post(() -> {
                    if (current != generation) return;
                    if (WARM.equals(key)) {
                        discardWarmup();
                        Log.d(TAG, "Classic voice prepared");
                        return;
                    }
                    if (!key.equals(id)) return;
                    if (rendering) {
                        classic.accept(key);
                        return;
                    }
                    Log.i(TAG, "Local playback complete");
                    finish();
                }); }
                public void onError(String key) { main.post(() -> {
                    if (current != generation) return;
                    if (WARM.equals(key)) discardWarmup();
                    else if (key.equals(id)) failed("Speech playback failed");
                }); }
            });
            ready = true;
            Log.i(TAG, "Local speech engine ready");
            if (text != null) play();
            else warmClassic();
        }));
    }
    void say(String line) {
        if (closed || line == null || line.isEmpty()) return;
        // The whole reply remains on screen. Speak a bounded first part even
        // for unusually detailed reports instead of silently dropping them.
        if (line.length() > 300) {
            int stop = line.lastIndexOf(". ", 298);
            if (stop < 80) stop = line.lastIndexOf(' ', 298);
            line = line.substring(0, stop > 0 ? stop : 298) + ".";
        }
        cancel();
        text = line;
        retry = false;
        activeStyle = style;
        rendering = activeStyle == CLASSIC;
        speaking.accept(true);
        main.postDelayed(timeout, 15000);
        if (ready) play();
        else if (engine == null) bind();
    }
    private void play() {
        id = "reply" + (++serial);
        // Prefer a different installed speaker per style. If only one is
        // available, vary pacing and keep the speaker's original pitch.
        boolean selected = activeStyle == CLASSIC && engine.setVoice(original) == TextToSpeech.SUCCESS;
        for (int i = 0; !selected && i < speakers.size(); i++) {
            android.speech.tts.Voice v = speakers.get((activeStyle + i) % speakers.size());
            if (engine.setVoice(v) == TextToSpeech.SUCCESS) {
                selected = true;
                Log.i(TAG, "Offline voice " + style() + " quality " + v.getQuality());
                break;
            }
        }
        if (!selected) { failed("Offline speech unavailable"); return; }
        engine.setPitch(activeStyle == CLASSIC ? .70f : 1.0f);
        engine.setSpeechRate(activeStyle == 0 ? .97f : activeStyle == 1 ? .90f : 1.05f);
        int result = rendering
            ? engine.synthesizeToFile(text, new Bundle(), new File(activity.getCacheDir(), id + ".wav"), id)
            : engine.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), id);
        if (result != TextToSpeech.SUCCESS) failed("Speech service disconnected");
    }
    boolean awaitingClassic(String key) { return !closed && rendering && key.equals(id); }
    void classicResult(String key, String result) {
        if (!awaitingClassic(key)) return;
        if ("unavailable".equals(result)) {
            if (!retry) {
                Log.w(TAG, "Classic output unavailable, retrying");
                retry = true;
                discardFile();
                play();
                return;
            }
            Log.w(TAG, "Classic effect unavailable, using local low pitch");
            error.accept("Droid audio unavailable. Using backup speech for this reply.");
            discardFile();
            rendering = false;
            play();
            return;
        }
        Log.i(TAG, "Classic droid " + ("playing".equals(result) ? "playback started" : "cancelled"));
        finish();
    }
    private void discardFile() {
        if (rendering && id != null) new File(activity.getCacheDir(), id + ".wav").delete();
    }
    private void failed(String reason) {
        discardFile();
        main.removeCallbacks(timeout);
        Log.w(TAG, reason);
        if (!closed && text != null && !retry) {
            retry = true;
            main.postDelayed(timeout, 15000);
            bind();
            return;
        }
        release();
        if (text != null) error.accept(reason);
        finish();
    }
    private void finish() {
        main.removeCallbacks(timeout);
        discardFile();
        text = null; id = null; rendering = false;
        speaking.accept(false);
    }
    void cancel() {
        if (text == null) return;
        if (engine != null) engine.stop();
        finish();
    }
    void close() { closed = true; cancel(); release(); }
}
