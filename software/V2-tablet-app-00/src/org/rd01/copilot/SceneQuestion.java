package org.rd01.copilot;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Narrow recovery for a fast, read-only question. Never edit a general
 * command or infer a wake word. The page still requires a name or live call. */
final class SceneQuestion {
    private static final Pattern FORM = Pattern.compile(
        "^((?:r d (?:zero|oh) one |r d |droid )?)what (?:do you|can you|you|do) see$");
    static final String QUERY = "what do you see";

    static String recover(String text, double[] scores) {
        Matcher m = FORM.matcher(text);
        if (!m.matches() || scores.length != text.split(" ").length) return null;
        int what = m.group(1).isEmpty() ? 0 : m.group(1).split(" ").length;
        for (int i=0; i<scores.length; i++) {
            // Only the short connecting words may be less distinct.
            double limit = i <= what || i == scores.length-1 ? .8 : .5;
            if (!(scores[i] >= limit)) return null;
        }
        return m.group(1) + QUERY;
    }
}
