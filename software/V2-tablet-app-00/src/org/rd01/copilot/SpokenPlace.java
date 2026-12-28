package org.rd01.copilot;

/** The offline dictionary splits two SoCal city names. Only translate complete
 * place queries from the fixed grammar. Leave dictation and controls untouched. */
final class SpokenPlace {
    private static final String[] PREFIXES = {"find ", "navigate to ", "preview from "};
    static String canonical(String command) {
        for (String prefix : PREFIXES) {
            if (!command.startsWith(prefix)) continue;
            switch (command.substring(prefix.length())) {
                case "east vale": return prefix + "eastvale";
                case "ha rupa valley":
                case "to rupa valley": return prefix + "jurupa valley";
                default: return command;
            }
        }
        return command;
    }
}
