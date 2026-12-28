package org.rd01.copilot;

import java.io.DataInputStream;
import java.io.IOException;

/** One producer, one consumer. Owner of the third slot is the mailbox.
 * No data is ever overwritten while it is being decoded. */
final class FrameMailbox {
    static final class Packet {
        byte[] jpeg = new byte[128 * 1024];
        int size, sequence, sent;
        long arrived;
        void read(DataInputStream input) throws IOException {
            size = input.readInt();
            if (size < 4 || size > 4194304) throw new IOException("Invalid frame size");
            sequence = input.readInt();
            sent = input.readInt();
            if (size > jpeg.length) jpeg = new byte[size];
            input.readFully(jpeg, 0, size);
            if (jpeg[0] != -1 || jpeg[1] != -40 || jpeg[size-2] != -1 || jpeg[size-1] != -39)
                throw new IOException("Invalid JPEG");
        }
    }
    private Packet pending = new Packet();
    private boolean full, done;
    volatile long replaced;
    synchronized Packet publish(Packet frame) {
        Packet free = pending;
        pending = frame;
        if (full) replaced++;
        full = true;
        notifyAll();
        return free;
    }
    synchronized Packet latest(Packet free) throws InterruptedException {
        while (!done && !full) wait();
        if (done) return null;
        Packet p = pending;
        pending = free;
        full = false;
        return p;
    }
    synchronized void close() { done = true; notifyAll(); }
    static int age(long piNow, int sent) { return (int)piNow - sent; } // uint32 clock wraps
}
