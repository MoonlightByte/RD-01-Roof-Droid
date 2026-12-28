package org.rd01.copilot;

public final class SceneQuestionTest {
    private static void check(String text, String expected, double... scores) {
        String answer = SceneQuestion.recover(text, scores);
        if (!java.util.Objects.equals(answer,expected)) throw new AssertionError(text + " -> " + answer);
    }
    public static void main(String[] args) {
        String named = "droid what do you see";
        check(named, named, 1,1,1,1,1);
        check(named, named, .81,.85,.51,.6,.83);
        check("droid what you see", named, .9,1,.7,1);
        check("what do see", "what do you see", 1,.7,.99);
        check("r d oh one what can you see", "r d oh one what do you see", 1,1,1,1,1,.55,.6,1);
        check("r d what do you see", null, .99,.79,1,1,1,1);
        check(named, null, .79,1,1,1,1);
        check(named, null, 1,.79,1,1,1);
        check(named, null, 1,1,.49,1,1);
        check(named, null, 1,1,1,1,.79);
        check(named, null, 1,1,1);
        check("droid what did you see", null, 1,1,1,1,1);
        check("droid what do you see turn left", null, 1,1,1,1,1,1,1);
        check("droid look behind", null, 1,1,1);
        check("droid what [unk] see", null, 1,1,.6,1);
        System.out.println("PASS scene variants, strict wake and anchors, no action recovery");
    }
}
