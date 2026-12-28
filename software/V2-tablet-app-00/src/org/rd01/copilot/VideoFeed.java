package org.rd01.copilot;

import android.graphics.Bitmap;
import android.os.SystemClock;

/** What BridgeVideo keeps for one picture source, whichever codec carries it.
 * The counters are the ones the page already reads through status(). */
abstract class VideoFeed {
    final long started = SystemClock.elapsedRealtime();
    final Bitmap preview = Bitmap.createBitmap(160, 90, Bitmap.Config.ARGB_8888);
    /** failed: report it to the page. over: this source is finished, carry on with JPEG. */
    volatile boolean failed, closed, over, wantSample;
    volatile long offset, last, received, drawn, bytes, stale, sampled, decode, render;
    volatile int sequence, age, sent;
    final long[] timings = new long[32 * 5];
    int used;
    abstract void start();
    abstract void cancel();
    abstract long replaced();
    abstract String codec();
    /** One picture reached the surface. Times in elapsedRealtime milliseconds. */
    final synchronized void posted(long posted, int age, int sent, int sequence, long decode, long render, long waited) {
        this.age = age; this.sent = sent; this.sequence = sequence; this.decode = decode; this.render = render;
        if (used < timings.length) {
            timings[used++] = last == 0 ? -1 : posted - last;
            timings[used++] = age;
            timings[used++] = decode;
            timings[used++] = render;
            timings[used++] = waited;
        }
        drawn++; last = posted;
    }
}
