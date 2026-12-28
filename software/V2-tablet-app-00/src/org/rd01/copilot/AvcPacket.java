package org.rd01.copilot;

import java.io.DataInputStream;
import java.io.IOException;

/** One H.264 picture as the station sends it on /api/video/units: a 16-byte header and one
 * Annex-B access unit. The Pi side is V2-simulator-00/pi/access-units.mjs. Plain Java, so the
 * framing and the checks can be tested off the tablet. Nothing here decodes video. */
final class AvcPacket {
    static final int HEADER = 16, KEY = 1, GAP = 2, MAX = 1 << 20;
    byte[] data = new byte[128 * 1024];
    int size, sequence, sent;
    boolean key, gap;
    long arrived;
    /** Where the parameter sets of a key picture lie in data, start codes included. */
    int spsAt, spsEnd, ppsAt, ppsEnd;

    /** Reads the next packet. False for a keep-alive, which carries no picture. */
    boolean read(DataInputStream input) throws IOException {
        size = input.readInt();
        sequence = input.readInt();
        sent = input.readInt();
        int flags = input.readUnsignedByte(), version = input.readUnsignedByte(), reserved = input.readUnsignedShort();
        if (size < 0 || size > MAX || version != 1 || reserved != 0 || (flags & ~(KEY | GAP)) != 0)
            throw new IOException("Unrecognized video packet");
        key = (flags & KEY) != 0;
        gap = (flags & GAP) != 0;
        if (size == 0) {
            if (flags != 0) throw new IOException("Unrecognized keep-alive");
            return false;
        }
        if (size < 6) throw new IOException("Invalid picture size");
        if (size > data.length) data = new byte[Math.min(MAX, size + size / 2)];
        input.readFully(data, 0, size);
        if (data[0] != 0 || data[1] != 0 || !(data[2] == 1 || data[2] == 0 && data[3] == 1))
            throw new IOException("Not an Annex-B picture");
        if (!layout()) throw new IOException("Picture does not match its header");
        return true;
    }

    /** Walks the units in front of the first slice. Every picture must hold a slice; a key picture
     * must bring SPS and PPS in front of an IDR slice. The slice data itself is not scanned. */
    private boolean layout() {
        spsAt = spsEnd = ppsAt = ppsEnd = -1;
        int at = 0, open = -1, openType = 0;
        while (at + 3 < size) {
            int code = data[at + 2] == 1 ? 3 : 4;
            if (at + code >= size) return false;
            int type = data[at + code] & 31;
            if (open >= 0) close(openType, open, at);
            if (type == 1 || type == 5) return !key || type == 5 && spsAt >= 0 && ppsAt >= 0;
            open = at; openType = type;
            at = next(at + code);
            if (at < 0) return false;                      // no slice in this picture
        }
        return false;
    }
    private void close(int type, int from, int to) {
        if (type == 7 && spsAt < 0) { spsAt = from; spsEnd = to; }
        else if (type == 8 && ppsAt < 0) { ppsAt = from; ppsEnd = to; }
    }
    /** Index of the next start code at or after from (its leading zero included), or -1. */
    private int next(int from) {
        for (int i = from; i + 2 < size; i++) {
            if ((data[i + 2] & 0xff) > 1) { i += 2; continue; }   // no start code can begin at i, i+1 or i+2
            if (data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1) return i > from && data[i - 1] == 0 ? i - 1 : i;
        }
        return -1;
    }
    byte[] sps() { return unit(spsAt, spsEnd); }
    byte[] pps() { return unit(ppsAt, ppsEnd); }
    /** One unit as the decoder wants its setup data: a four-byte start code, no trailing zeros. */
    private byte[] unit(int from, int to) {
        from += data[from + 2] == 1 ? 3 : 4;
        while (to > from && data[to - 1] == 0) to--;
        byte[] out = new byte[4 + to - from];
        out[3] = 1;
        System.arraycopy(data, from, out, 4, to - from);
        return out;
    }

    /** Picture size from a sequence parameter set (start code included), as {width, height},
     * or null if this parser does not cover the stream. Used to refuse a picture of the wrong
     * shape before a decoder is opened; the decoder reads the set itself. */
    static int[] dimensions(byte[] sps) {
        int start = sps.length > 3 && sps[2] == 1 ? 3 : 4;
        if (sps.length < start + 4 || (sps[start] & 31) != 7) return null;
        // Remove the emulation prevention bytes (00 00 03 -> 00 00).
        byte[] b = new byte[sps.length - start - 1];
        int n = 0, zeros = 0;
        for (int i = start + 1; i < sps.length; i++) {
            if (zeros >= 2 && sps[i] == 3) { zeros = 0; continue; }
            zeros = sps[i] == 0 ? zeros + 1 : 0;
            b[n++] = sps[i];
        }
        try {
            Bits r = new Bits(b, n);
            int profile = r.bits(8);
            r.bits(16);                                     // constraint flags and level
            r.ue();                                         // seq_parameter_set_id
            int chroma = 1;
            if (profile == 100 || profile == 110 || profile == 122 || profile == 244 || profile == 44 ||
                    profile == 83 || profile == 86 || profile == 118 || profile == 128 || profile == 138 || profile == 139 || profile == 134) {
                chroma = r.ue();
                if (chroma == 3) r.bits(1);
                r.ue(); r.ue(); r.bits(1);
                if (r.bits(1) != 0) return null;            // scaling lists: not used by the Pi encoder
            }
            r.ue();                                         // log2_max_frame_num_minus4
            int order = r.ue();
            if (order == 0) r.ue();
            else if (order == 1) {
                r.bits(1); r.se(); r.se();
                for (int i = r.ue(); i > 0; i--) r.se();
            }
            r.ue(); r.bits(1);                              // reference frames, gaps allowed
            int widthMbs = r.ue() + 1, heightUnits = r.ue() + 1, frameOnly = r.bits(1);
            if (frameOnly == 0) r.bits(1);
            r.bits(1);
            int width = widthMbs * 16, height = heightUnits * 16 * (2 - frameOnly);
            if (r.bits(1) != 0) {
                int unitX = chroma == 0 ? 1 : chroma == 3 ? 1 : 2, unitY = (chroma == 1 ? 2 : 1) * (2 - frameOnly);
                int left = r.ue(), right = r.ue(), top = r.ue(), bottom = r.ue();
                width -= unitX * (left + right);
                height -= unitY * (top + bottom);
            }
            return width > 0 && height > 0 ? new int[]{width, height} : null;
        } catch (RuntimeException e) { return null; }
    }
    private static final class Bits {
        private final byte[] b; private final int end; private int at;
        Bits(byte[] b, int length) { this.b = b; end = length * 8; }
        int bits(int count) {
            int v = 0;
            for (; count > 0; count--, at++) {
                if (at >= end) throw new IllegalStateException();
                v = v << 1 | (b[at >> 3] >> (7 - (at & 7)) & 1);
            }
            return v;
        }
        int ue() {
            int zeros = 0;
            while (bits(1) == 0) if (++zeros > 24) throw new IllegalStateException();
            return (1 << zeros) - 1 + bits(zeros);
        }
        int se() { int v = ue(); return (v & 1) != 0 ? (v + 1) / 2 : -(v / 2); }
    }
}
