package org.rd01.copilot;

/** Budget for opted-in foreground Wi-Fi discovery. Keep across link flaps. */
final class ScanWindow {
    private final long[] requests = new long[4];
    private int next, count;

    boolean take(long now) {
        if (count > 0 && now - requests[(next + 3) % 4] < 20_000) return false;
        if (count == 4 && now - requests[next] < 121_000) return false;
        requests[next] = now;
        next = (next + 1) % 4;
        if (count < 4) count++;
        return true;
    }
}
