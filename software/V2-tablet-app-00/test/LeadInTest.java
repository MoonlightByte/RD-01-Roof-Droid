package org.rd01.copilot;

public final class LeadInTest {
    private static void check(String text, int expected, double... scores) {
        int drop = LeadIn.count(text, scores);
        if (drop != expected) throw new AssertionError(text + " -> " + drop);
    }
    public static void main(String[] args) {
        check("how droid what did you see", 1, .5,1,1,1,1,1);
        check("ha r d what did you see", 1, .43,1,1,1,1,1,1);
        check("how droid", 1, .4,1);
        check("how a droid what do you see", 2, .4,.6,1,1,1,1,1);
        check("droid what did you see", 0, 1,1,1,1,1);
        check("droid what did you see", 0, .5,1,1,1,1);         // an unsure name stays, and is refused later
        check("how what did you see", 0, .5,1,1,1,1);           // no name
        check("stop droid", 0, .95,1);                          // a clear word is speech, not noise
        check("one two three droid look left", 0, .3,.3,.3,1,1,1);
        check("how", 0, .35);
        check("", 0);
        check("how droid", 0, .4);                              // scores missing
        check("how android look left", 0, .4,1,1,1);
        System.out.println("PASS noise before the name, no unnamed or clear words dropped");
    }
}
