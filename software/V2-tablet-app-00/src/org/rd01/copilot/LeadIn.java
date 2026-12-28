package org.rd01.copilot;

import java.util.regex.Pattern;

/** After about five quiet seconds the recogniser hears room noise as a short
 * word such as "how". It then joins the next request ("how droid what did you
 * see") and its low score used to discard the whole request. Drop up to two
 * unsure words, and only in front of the droid's name. Every word that stays
 * keeps its own score, so the usual limits still decide. */
final class LeadIn {
    private static final Pattern NAMED = Pattern.compile("^(?:droid|r d)\\b.*");
    static int count(String text, double[] scores) {
        String[] words = text.split(" ");
        if (scores.length != words.length) return 0;
        String rest = text;
        for (int i=0; i<words.length; i++) {
            if (NAMED.matcher(rest).matches()) return i;
            if (i==2 || i==words.length-1 || !(scores[i] < .8)) return 0;
            rest = rest.substring(words[i].length()+1);
        }
        return 0;
    }
}
