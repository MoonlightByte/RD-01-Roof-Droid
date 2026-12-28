package org.rd01.copilot;

/** Decides which H.264 pictures may go to the decoder. A picture other than a key picture
 * builds on the ones before it, so after one is missed or refused, everything waits for the
 * next key picture. A picture that is merely late is still decoded, so that the ones after it
 * can be: whether it is shown is decided when it is ready (fresh). One thread. Plain Java. */
final class AvcGate {
    static final int FEED = 0, WAIT = 1;
    /** Maximum estimated age from Pi send to decoder output, in ms. */
    static final int OLDEST = 200, EARLIEST = -250;
    private boolean started, needKey = true;
    private int last;
    long gaps, waited;

    /** age: milliseconds from the station's send time to now, on the shared clock estimate. */
    static boolean fresh(int age) { return age <= OLDEST && age >= EARLIEST; }

    int offer(int sequence, boolean key) {
        if (started && sequence != last + 1) { gaps++; needKey = true; }
        started = true;
        last = sequence;
        if (needKey) {
            if (!key) { waited++; return WAIT; }
            needKey = false;
        }
        return FEED;
    }
    /** The picture just offered could not be given to the decoder after all. */
    void lost() { needKey = true; }
    boolean waiting() { return needKey; }
}
