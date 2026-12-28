package org.rd01.copilot;

/** Retry policy before the droid has served its page. Times are monotonic milliseconds. */
final class StartupRetry {
    private long firstFailure = -1;

    void reset() { firstFailure = -1; }

    int delay(long now) {
        if (firstFailure < 0) firstFailure = now;
        return now - firstFailure >= 60_000 ? 12_000 : 4_000;
    }
}
