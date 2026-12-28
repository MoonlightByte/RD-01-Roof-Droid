package org.rd01.copilot;

import java.io.IOException;
import java.util.Arrays;
import java.util.function.BooleanSupplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

/** SpeechService invokes these methods on its recognition thread. Keep command
 * recognition authoritative. Replay only an address candidate through the
 * shared local model. Free-form results can never become actuator commands. */
final class AddressRecognizer extends Recognizer {
    private final Model model;
    private final BooleanSupplier dialog;
    private static final int SAMPLES=16000*14;
    private final SpeechWindow audio = new SpeechWindow(SAMPLES);
    private boolean overflow;
    private static final String WAKE = "^(droid|r d(?: (?:zero|oh) one)?)\\b *";
    private static final String ACTION = "(find|navigate to) .+";
    private static final String CONTROL = "confirm|start route|repeat|repeat that|next|one|two|three|four|first|second|third|fourth|cancel|cancel destination|correction|correct|start over|try again|skip|skip zip|no zip|guided entry|enter address|back to map|back to maps|back to bridge|return to bridge|cancel route|stop navigation|stop|halt|preview from .+";
    AddressRecognizer(Model model, BooleanSupplier dialog) throws IOException {
        super(model, 16000f, Voice.phrases());
        this.model = model;
        this.dialog = dialog;
    }
    @Override public boolean acceptWaveForm(short[] data, int n) {
        // Retain the most recent phrase even after long silence.
        if (n<=SAMPLES) audio.append(data,n);
        else overflow=true;
        return super.acceptWaveForm(data, n);
    }
    private void clearAudio() {
        audio.clear();
        overflow = false;
    }
    @Override public void reset() { clearAudio(); super.reset(); }
    @Override public void close() { clearAudio(); super.close(); }
    @Override public String getFinalResult() { clearAudio(); return super.getFinalResult(); }
    private static String withoutLeadIn(String result) {
        try {
            JSONObject r = new JSONObject(result);
            String text = r.optString("text", "").trim();
            JSONArray words = r.optJSONArray("result");
            if (words == null) return result;
            double[] scores = new double[words.length()];
            for (int i=0; i<scores.length; i++) scores[i] = words.getJSONObject(i).optDouble("conf", 0);
            int drop = LeadIn.count(text, scores);
            if (drop == 0) return result;
            JSONArray kept = new JSONArray();
            for (int i=drop; i<scores.length; i++) kept.put(words.get(i));
            String[] split = text.split(" ", drop+1);
            android.util.Log.d("RD01Speech", "Noise before the name dropped");
            return r.put("text", split[drop]).put("result", kept).toString();
        } catch (JSONException ignored) { return result; }
    }
    @Override public String getResult() {
        String fixed = withoutLeadIn(super.getResult());
        try {
            String words = new JSONObject(fixed).optString("text", "").trim();
            String bare = words.replaceFirst(WAKE, "");
            // Preserve all word confidences and the original wake prefix. Avoid
            // a second decoding pass turning these names back into non-places.
            String place = SpokenPlace.canonical(bare);
            if (!place.equals(bare) && !overflow && audio.size() > 0) {
                return new JSONObject(fixed).put("text",
                        words.substring(0, words.length()-bare.length()) + place).toString();
            }
            boolean active = dialog.getAsBoolean();
            if (bare.matches("navigate to (work|the store|the charger|my regular stop)|find destination")) return fixed;
            if (!words.equals(bare) && !bare.matches(ACTION) &&
                    Arrays.asList(Voice.COMMANDS).contains(bare)) return fixed;
            if (overflow || audio.size() == 0 || words.isEmpty() ||
                (!words.contains("[unk]") && (bare.matches(CONTROL) || bare.isEmpty()))) return fixed;
            if (!active && !bare.matches(ACTION) && !(words.contains("[unk]") && !words.equals(bare))) return fixed;
            try (Recognizer free = new Recognizer(model, 16000f)) {
                free.acceptWaveForm(audio.ordered(), audio.size()); // wiped by clearAudio in finally
                JSONObject candidate = new JSONObject(free.getFinalResult());
                String text = candidate.optString("text", "").trim();
                String command = text.replaceFirst(WAKE, "");
                // A recognized navigation prefix from the constrained pass can
                // recover a poorly transcribed wake word, never an action.
                if (!words.equals(bare) && bare.matches(ACTION) && text.equals(command))
                    text = "droid " + text.replaceFirst("^\\S+ (?=navigate to |find )", "");
                if (!active && !text.replaceFirst(WAKE, "").matches(ACTION)) {
                    // Carry over the fixed navigation verb only when the
                    // rest is a number-led search. Never promote free speech.
                    if (bare.matches(ACTION) && command.matches("\\S+ (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) .+"))
                        text = (words.equals(bare) ? "" : "droid ") + "find " + command.substring(command.indexOf(' ') + 1);
                    else return fixed;
                }
                if (text.isEmpty() || command.matches(CONTROL)) return fixed;
                return candidate.put("text", text).put("address", true).toString();
            }
        } catch (IOException | JSONException | RuntimeException ignored) {
            return fixed;
        } finally { clearAudio(); }
    }
}
