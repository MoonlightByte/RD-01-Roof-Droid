package org.rd01.copilot;

import java.io.DataInputStream;
import java.io.IOException;

/** One camera result from the droid's /api/vision feed (host/vision-feed.mjs). Immutable.
 *  Record, big-endian: u16 size of the rest, u8 version = 1, u8 flags (bit 0: observing),
 *  u32 sequence, u32 published, u32 sent (Pi monotonic ms), u8 count, then per box
 *  u16 x, y, w, h (fractions times 65535), u8 confidence times 255, u8 name length, ASCII name. */
final class BoxRecord {
    static final int VERSION = 1, FIXED = 15, MAX = 1024, MAX_BOXES = 20;
    final boolean observing;
    final long sequence, published, sent;
    final int count;
    final float[] box;        // x, y, w, h for each box, fractions of the picture
    final String[] name;
    final boolean[] warm;     // drawn in amber: the page's WARM set

    private BoxRecord(boolean observing, long sequence, long published, long sent, int count,
            float[] box, String[] name, boolean[] warm) {
        this.observing = observing; this.sequence = sequence; this.published = published; this.sent = sent;
        this.count = count; this.box = box; this.name = name; this.warm = warm;
    }
    static boolean warm(String name) {
        return name.equals("person") || name.equals("possible cyclist") || name.equals("bicycle") || name.equals("motorcycle");
    }
    private static long u32(byte[] b, int at) {
        return (b[at]&255L)<<24 | (b[at+1]&255L)<<16 | (b[at+2]&255L)<<8 | (b[at+3]&255L);
    }
    private static int u16(byte[] b, int at) { return (b[at]&255)<<8 | (b[at+1]&255); }

    /** The record held in the first length bytes (the part after the size field), or null if it is not one. */
    static BoxRecord parse(byte[] r, int length) {
        if (r == null || length < FIXED || length > MAX || length > r.length || (r[0]&255) != VERSION) return null;
        int count = r[14]&255, at = FIXED;
        if (count > MAX_BOXES) return null;
        float[] box = new float[count*4]; String[] name = new String[count]; boolean[] warm = new boolean[count];
        for (int i = 0; i < count; i++) {
            if (at+10 > length) return null;
            float x = u16(r,at)/65535f, y = u16(r,at+2)/65535f, w = u16(r,at+4)/65535f, h = u16(r,at+6)/65535f;
            int letters = r[at+9]&255;
            if (letters > 24 || at+10+letters > length || w <= 0 || h <= 0 || x+w > 1.001f || y+h > 1.001f) return null;
            char[] text = new char[letters];
            for (int k = 0; k < letters; k++) {
                int c = r[at+10+k]&255;
                if (c < 32 || c > 126) return null;
                text[k] = (char)c;
            }
            box[i*4] = x; box[i*4+1] = y; box[i*4+2] = w; box[i*4+3] = h;
            name[i] = new String(text); warm[i] = warm(name[i]);
            at += 10+letters;
        }
        if (at != length) return null;
        boolean observing = (r[1]&1) != 0;
        if (!observing && count != 0) return null;
        return new BoxRecord(observing, u32(r,2), u32(r,6), u32(r,10), count, box, name, warm);
    }
    /** Reads the next record. A record that does not parse ends the stream: the caller reconnects. */
    static BoxRecord read(DataInputStream in, byte[] scratch) throws IOException {
        int size = in.readUnsignedShort();
        if (size < FIXED || size > MAX || size > scratch.length) throw new IOException("Vision record size");
        in.readFully(scratch, 0, size);
        BoxRecord record = parse(scratch, size);
        if (record == null) throw new IOException("Vision record");
        return record;
    }
    /** True when the other result would draw the same picture. */
    boolean sameBoxes(BoxRecord other) {
        if (other == null || observing != other.observing || count != other.count) return false;
        for (int i = 0; i < count; i++) if (!name[i].equals(other.name[i])) return false;
        return java.util.Arrays.equals(box, other.box);
    }
}
