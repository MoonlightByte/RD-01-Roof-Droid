package org.rd01.copilot;

public final class SpokenPlaceTest {
    public static void main(String[] args) {
        for (String prefix : new String[]{"find ", "navigate to ", "preview from "}) {
            check(prefix+"east vale", prefix+"eastvale");
            check(prefix+"ha rupa valley", prefix+"jurupa valley");
            check(prefix+"to rupa valley", prefix+"jurupa valley");
        }
        for (String s : new String[]{"east vale", "turn left", "find east vale street",
                "find two hundred east vale street", "navigate to valley", "find [unk] valley",
                "navigate to ha rupa valley drive", "confirm", "stop", "find los angeles"})
            check(s,s);
        System.out.println("PASS exact place aliases, preserved streets and controls");
    }
    private static void check(String from,String expected) {
        if (!SpokenPlace.canonical(from).equals(expected)) throw new AssertionError(from);
    }
}
