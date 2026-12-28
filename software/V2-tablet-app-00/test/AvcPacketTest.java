package org.rd01.copilot;

import java.io.*;
import java.nio.file.*;
import java.util.*;

/** The tablet's side of /api/video/units, without a tablet: packet framing, the checks on each
 * picture, the parameter sets handed to the decoder, and the rule for what the decoder may see.
 * Run with assertions on; the first argument is V2-simulator-00/test/fixtures/avc-320x180
 * (the .h264 and .json that the Pi-side tests use). */
public final class AvcPacketTest {
    private static byte[] packet(byte[] unit, int sequence, int sent, int flags, int version, int reserved) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(data);
        out.writeInt(unit.length); out.writeInt(sequence); out.writeInt(sent);
        out.writeByte(flags); out.writeByte(version); out.writeShort(reserved);
        out.write(unit);
        return data.toByteArray();
    }
    private static DataInputStream in(byte[]... parts) throws IOException {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] p : parts) all.write(p);
        return new DataInputStream(new ByteArrayInputStream(all.toByteArray()));
    }
    private static byte[] bytes(int... values) {
        byte[] b = new byte[values.length];
        for (int i = 0; i < b.length; i++) b[i] = (byte) values[i];
        return b;
    }
    private static void refused(byte[] data, String why) {
        try { new AvcPacket().read(in(data)); throw new AssertionError("accepted: " + why); }
        catch (IOException expected) { /* refused */ }
    }
    /** Exp-Golomb writer, to build parameter sets the encoder fixture does not cover. */
    private static final class Bits {
        final ArrayList<Integer> bits = new ArrayList<>();
        Bits put(int value, int count) { for (int i = count - 1; i >= 0; i--) bits.add(value >> i & 1); return this; }
        Bits ue(int v) { int n = 32 - Integer.numberOfLeadingZeros(v + 1); return put(0, n - 1).put(v + 1, n); }
        byte[] unit(int header) {
            while (bits.size() % 8 != 0) bits.add(0);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            out.write(0); out.write(0); out.write(0); out.write(1); out.write(header);
            int zeros = 0;
            for (int i = 0; i < bits.size(); i += 8) {
                int b = 0;
                for (int k = 0; k < 8; k++) b = b << 1 | bits.get(i + k);
                if (zeros >= 2 && b <= 3) { out.write(3); zeros = 0; }       // emulation prevention
                out.write(b);
                zeros = b == 0 ? zeros + 1 : 0;
            }
            return out.toByteArray();
        }
    }
    private static byte[] sps(int profile, int widthMbs, int heightMbs, int cropRight, int cropBottom) {
        Bits b = new Bits().put(profile, 8).put(0, 8).put(40, 8).ue(0);
        if (profile == 100) b.ue(1).ue(0).ue(0).put(0, 1).put(0, 1);
        b.ue(0).ue(2).ue(1).put(0, 1).ue(widthMbs - 1).ue(heightMbs - 1).put(1, 1).put(1, 1);
        boolean crop = cropRight != 0 || cropBottom != 0;
        b.put(crop ? 1 : 0, 1);
        if (crop) b.ue(0).ue(cropRight).ue(0).ue(cropBottom);
        return b.put(0, 1).put(1, 1).unit(0x67);
    }

    public static void main(String[] args) throws Exception {
        byte[] stream = Files.readAllBytes(Paths.get(args[0] + ".h264"));
        String json = new String(Files.readAllBytes(Paths.get(args[0] + ".json")), "UTF-8");
        // The list of {"size": n, "key": true|false} entries, in order.
        ArrayList<int[]> truth = new ArrayList<>();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"size\":\\s*(\\d+),\\s*\"key\":\\s*(true|false)").matcher(json);
        while (m.find()) truth.add(new int[]{Integer.parseInt(m.group(1)), m.group(2).equals("true") ? 1 : 0});
        assert truth.size() == 60;

        // Every picture of the fixture, framed as the station frames it, with keep-alives between.
        ByteArrayOutputStream wire = new ByteArrayOutputStream();
        int at = 0;
        for (int i = 0; i < truth.size(); i++) {
            byte[] unit = Arrays.copyOfRange(stream, at, at + truth.get(i)[0]); at += unit.length;
            if (i % 7 == 0) wire.write(packet(new byte[0], 0, 5, 0, 1, 0));
            wire.write(packet(unit, i - 3, 1000 + 50 * i, truth.get(i)[1] | (i == 20 ? AvcPacket.GAP : 0), 1, 0));
        }
        assert at == stream.length;
        DataInputStream input = in(wire.toByteArray());
        AvcPacket p = new AvcPacket();
        byte[] firstSps = null, firstPps = null;
        int pictures = 0, alive = 0;
        at = 0;
        while (input.available() > 0) {
            if (!p.read(input)) { alive++; assert p.sent == 5 && p.size == 0; continue; }
            int[] t = truth.get(pictures);
            assert p.size == t[0] && p.sequence == pictures - 3 && p.sent == 1000 + 50 * pictures;
            assert p.key == (t[1] == 1) && p.gap == (pictures == 20);
            for (int i = 0; i < p.size; i++) assert p.data[i] == stream[at + i];
            if (p.key) {
                byte[] sps = p.sps(), pps = p.pps();
                assert sps[0] == 0 && sps[1] == 0 && sps[2] == 0 && sps[3] == 1 && (sps[4] & 31) == 7 && sps[5] == 66;
                assert pps[3] == 1 && (pps[4] & 31) == 8 && sps[sps.length - 1] != 0 && pps[pps.length - 1] != 0;
                assert Arrays.equals(AvcPacket.dimensions(sps), new int[]{320, 180});
                if (firstSps == null) { firstSps = sps; firstPps = pps; }
                assert Arrays.equals(sps, firstSps) && Arrays.equals(pps, firstPps);
            }
            at += p.size; pictures++;
        }
        assert pictures == 60 && alive == 9;
        System.out.println("PASS 60 fixture pictures and 9 keep-alives read back byte for byte; SPS gives 320 x 180, baseline");

        // Picture sizes from hand-built parameter sets, cropping and emulation prevention included.
        assert Arrays.equals(AvcPacket.dimensions(sps(66, 80, 45, 0, 0)), new int[]{1280, 720});
        assert Arrays.equals(AvcPacket.dimensions(sps(66, 120, 68, 0, 4)), new int[]{1920, 1080});
        assert Arrays.equals(AvcPacket.dimensions(sps(100, 120, 68, 0, 4)), new int[]{1920, 1080});
        assert Arrays.equals(AvcPacket.dimensions(sps(66, 40, 23, 0, 4)), new int[]{640, 360});
        assert Arrays.equals(AvcPacket.dimensions(sps(77, 54, 30, 2, 0)), new int[]{860, 480});
        assert AvcPacket.dimensions(bytes(0, 0, 0, 1, 0x67, 66)) == null;
        assert AvcPacket.dimensions(bytes(0, 0, 0, 1, 0x68, 1, 2, 3, 4)) == null;
        byte[] whole = sps(66, 80, 45, 0, 0);
        for (int cut = 5; cut < whole.length - 2; cut++) assert AvcPacket.dimensions(Arrays.copyOf(whole, cut)) == null : "cut at " + cut;
        assert AvcPacket.dimensions(bytes(0, 0, 1, 0x67, 66, 0, 40, 0, 0, 3, 0, 0, 3, 0, 0, 3, 0)) == null;      // no end to a number
        System.out.println("PASS picture size from baseline, main and high parameter sets; damaged sets give no size");

        // What is refused before any byte reaches a decoder.
        byte[] sps = sps(66, 80, 45, 0, 0), pps = bytes(0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80);
        byte[] idr = bytes(0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21), slice = bytes(0, 0, 0, 1, 0x41, 0x9a, 0x02, 0x04);
        byte[] sei = bytes(0, 0, 1, 0x06, 5, 1, 0x80), short3 = bytes(0, 0, 1, 0x41, 0x9a, 0x02, 0x04);
        ByteArrayOutputStream k = new ByteArrayOutputStream();
        k.write(sps); k.write(pps); k.write(sei); k.write(idr);
        byte[] key = k.toByteArray();
        assert new AvcPacket().read(in(packet(key, 1, 2, AvcPacket.KEY, 1, 0)));
        assert new AvcPacket().read(in(packet(slice, 1, 2, 0, 1, 0)));
        assert new AvcPacket().read(in(packet(short3, 1, 2, 0, 1, 0)));
        assert new AvcPacket().read(in(packet(idr, 1, 2, 0, 1, 0)));                  // usable only after a key picture
        AvcPacket q = new AvcPacket();
        q.read(in(packet(key, 1, 2, AvcPacket.KEY, 1, 0)));
        assert Arrays.equals(q.sps(), sps) && Arrays.equals(q.pps(), pps);
        refused(packet(slice, 1, 2, AvcPacket.KEY, 1, 0), "key flag on an ordinary picture");
        refused(packet(idr, 1, 2, AvcPacket.KEY, 1, 0), "key picture without parameter sets");
        ByteArrayOutputStream noPps = new ByteArrayOutputStream(); noPps.write(sps); noPps.write(idr);
        refused(packet(noPps.toByteArray(), 1, 2, AvcPacket.KEY, 1, 0), "key picture without PPS");
        ByteArrayOutputStream noSlice = new ByteArrayOutputStream(); noSlice.write(sps); noSlice.write(pps);
        refused(packet(noSlice.toByteArray(), 1, 2, 0, 1, 0), "no slice");
        refused(packet(slice, 1, 2, 0, 2, 0), "unknown version");
        refused(packet(slice, 1, 2, 0, 1, 1), "reserved bits");
        refused(packet(slice, 1, 2, 4, 1, 0), "unknown flag");
        refused(packet(new byte[0], 1, 2, AvcPacket.KEY, 1, 0), "keep-alive with a flag");
        refused(packet(bytes(0, 0, 1, 0x41, 1), 1, 2, 0, 1, 0), "too short");
        refused(packet(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46), 1, 2, 0, 1, 0), "a JPEG");
        refused(packet(bytes(0, 0, 0, 0, 0, 0, 0, 0), 1, 2, 0, 1, 0), "zeros");
        refused(packet(bytes(0, 0, 0, 1), 1, 2, 0, 1, 0), "start code only");
        for (int size : new int[]{-1, AvcPacket.MAX + 1, Integer.MIN_VALUE}) {
            byte[] bad = packet(slice, 1, 2, 0, 1, 0);
            bad[0] = (byte) (size >> 24); bad[1] = (byte) (size >> 16); bad[2] = (byte) (size >> 8); bad[3] = (byte) size;
            refused(bad, "size " + size);
        }
        try { new AvcPacket().read(in(Arrays.copyOf(packet(slice, 1, 2, 0, 1, 0), 20))); throw new AssertionError("truncated packet accepted"); }
        catch (EOFException expected) { /* the stream ended inside a picture */ }
        // A picture larger than the starting buffer, up to the limit, with no allocation beyond the limit.
        byte[] big = new byte[AvcPacket.MAX];
        System.arraycopy(slice, 0, big, 0, slice.length);
        Arrays.fill(big, slice.length, big.length, (byte) 0x55);
        AvcPacket large = new AvcPacket();
        assert large.read(in(packet(big, 9, 9, 0, 1, 0))) && large.size == AvcPacket.MAX && large.data.length == AvcPacket.MAX;
        assert large.read(in(packet(slice, 9, 9, 0, 1, 0))) && large.size == slice.length;
        System.out.println("PASS 16 malformed packets refused; a 1 MiB picture is read without a larger buffer");

        // The gate: what the decoder may be given.
        AvcGate g = new AvcGate();
        assert g.waiting();
        assert g.offer(10, false) == AvcGate.WAIT && g.offer(11, false) == AvcGate.WAIT;             // joined mid-group
        assert g.offer(12, true) == AvcGate.FEED && g.offer(13, false) == AvcGate.FEED;
        assert g.offer(15, false) == AvcGate.WAIT : "a missing picture";                            // 14 never came
        assert g.offer(16, false) == AvcGate.WAIT && g.offer(17, true) == AvcGate.FEED;
        g.lost();                                                                                    // the decoder had no room
        assert g.offer(18, false) == AvcGate.WAIT && g.offer(19, true) == AvcGate.FEED;
        assert g.offer(19, false) == AvcGate.WAIT : "a repeated number";
        assert g.offer(20, true) == AvcGate.FEED;
        assert g.offer(0x7fffffff, true) == AvcGate.FEED && g.offer(0x80000000, false) == AvcGate.FEED : "counter wrap";
        assert g.gaps == 3 && g.waited == 6 : g.gaps + " " + g.waited;
        // A late picture is decoded but not shown; these are the JPEG feed's limits.
        assert AvcGate.fresh(0) && AvcGate.fresh(200) && AvcGate.fresh(-250) && !AvcGate.fresh(201) && !AvcGate.fresh(-251);
        assert !AvcGate.fresh(FrameMailbox.age(5, -500)) && AvcGate.fresh(FrameMailbox.age(5, -100)) : "clock wrap";
        // A long run: every picture fed is either a key picture or directly follows a fed picture.
        Random r = new Random(20261218);
        AvcGate h = new AvcGate();
        int last = -2, fed = 0; boolean lastFed = false;
        for (int i = 0; i < 2000000; i++) {
            if (r.nextInt(50) == 0) { lastFed = false; continue; }                                   // lost on the way
            boolean isKey = i % 20 == 0;
            int verdict = h.offer(i, isKey);
            if (verdict == AvcGate.FEED) {
                assert isKey || lastFed && last == i - 1 : "picture " + i + " fed without its reference";
                if (r.nextInt(60) == 0) { h.lost(); lastFed = false; } else { lastFed = true; fed++; }
            } else lastFed = false;
            last = i;
        }
        assert fed > 400000 && fed < 1800000 : fed;
        System.out.println("PASS gate: join, gap, decoder full, repeat, wrap, freshness; 2,000,000 random pictures, " + fed + " fed, none without its reference");
    }
}
