package org.rd01.copilot;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;

/** Plain-JVM test of the tablet's reader for the droid's pushed camera results.
 *  java -ea org.rd01.copilot.BoxRecordTest V2-tablet-app-00/test/fixtures/vision-records.bin
 *  The fixture is written by V2-tablet-ui-00/test/vision-fixture.mjs with the droid's own encoder. */
public final class BoxRecordTest {
    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
    private static boolean near(float a, double b) { return Math.abs(a-b) < 1e-4; }
    private static byte[] record(int flags, int count, byte[] boxes) {
        byte[] r = new byte[15+boxes.length];
        r[0] = 1; r[1] = (byte)flags; r[5] = 9; r[14] = (byte)count;
        System.arraycopy(boxes, 0, r, 15, boxes.length);
        return r;
    }
    private static byte[] box(int x, int y, int w, int h, String name) {
        byte[] b = new byte[10+name.length()];
        int[] v = {x,y,w,h};
        for (int i = 0; i < 4; i++) { b[i*2] = (byte)(v[i]>>8); b[i*2+1] = (byte)v[i]; }
        b[8] = (byte)200; b[9] = (byte)name.length();
        for (int i = 0; i < name.length(); i++) b[10+i] = (byte)name.charAt(i);
        return b;
    }
    private static byte[] framed(byte[] body, int size) {
        byte[] out = new byte[2+body.length];
        out[0] = (byte)(size>>8); out[1] = (byte)size;
        System.arraycopy(body, 0, out, 2, body.length);
        return out;
    }
    public static void main(String[] args) throws Exception {
        byte[] fixture = Files.readAllBytes(Paths.get(args[0])), scratch = new byte[BoxRecord.MAX];
        DataInputStream in = new DataInputStream(new ByteArrayInputStream(fixture));
        BoxRecord a = BoxRecord.read(in, scratch), b = BoxRecord.read(in, scratch), c = BoxRecord.read(in, scratch), d = BoxRecord.read(in, scratch);
        boolean ended = false;
        try { BoxRecord.read(in, scratch); } catch (EOFException e) { ended = true; }
        check(ended, "the stream ends after four records");
        check(a.observing && a.sequence == 7 && a.published == 123456 && a.sent == 123460 && a.count == 2, "first record header");
        check(a.name[0].equals("person") && a.warm[0] && near(a.box[0],.25) && near(a.box[1],.2) && near(a.box[2],.2) && near(a.box[3],.6), "person box");
        check(a.name[1].equals("possible cyclist") && a.warm[1] && a.box[4] == 0 && a.box[5] == 0 && a.box[6] == 1 && a.box[7] == 1, "whole-frame box");
        check(!b.observing && b.count == 0 && b.published == 4294967295L && b.sequence == 8, "not observing carries no boxes; 32-bit times are unsigned");
        check(c.count == BoxRecord.MAX_BOXES && c.name[19].equals("car") && !c.warm[19] && near(c.box[19*4],19/40.0), "at most twenty boxes");
        check(d.observing && d.count == 0, "observing with nothing in view");
        System.out.println("PASS four records from the droid's encoder read back: header, boxes, names, colours, limits");

        check(a.sameBoxes(a) && !a.sameBoxes(b) && !a.sameBoxes(null) && !d.sameBoxes(b), "sameBoxes");
        BoxRecord moved = BoxRecord.parse(record(1, 1, box(100,200,300,400,"person")), 15+16);
        BoxRecord again = BoxRecord.parse(record(1, 1, box(100,200,300,400,"person")), 15+16);
        BoxRecord other = BoxRecord.parse(record(1, 1, box(101,200,300,400,"person")), 15+16);
        BoxRecord named = BoxRecord.parse(record(1, 1, box(100,200,300,400,"parson")), 15+16);
        check(moved != null && moved.sameBoxes(again) && !moved.sameBoxes(other) && !moved.sameBoxes(named), "a moved or renamed box is a change; a repeat is not");
        System.out.println("PASS a repeated result is recognised, a moved or renamed box is a change");

        int refused = 0, cases = 0;
        byte[] good = record(1, 1, box(100,200,300,400,"person"));
        check(BoxRecord.parse(good, good.length) != null, "the well-formed case parses");
        byte[][] bad = {
            Arrays.copyOf(good, 14),                                    // shorter than a header
            record(1, 1, new byte[0]),                                  // a box promised, none sent
            record(1, 21, new byte[0]),                                 // more boxes than allowed
            record(1, 1, Arrays.copyOf(box(1,1,1,1,"person"), 12)),     // name cut short
            record(1, 1, box(100,200,0,400,"person")),                  // no width
            record(1, 1, box(100,200,300,0,"person")),                  // no height
            record(1, 1, box(60000,200,10000,400,"person")),            // reaches past the right edge
            record(1, 1, box(100,60000,300,10000,"person")),            // reaches past the bottom
            record(1, 1, box(100,200,300,400,"peréon")),           // a byte that is not printable ASCII
            record(1, 1, box(100,200,300,400,"a name of more than twenty-four letters")),
            record(0, 1, box(100,200,300,400,"person")),                // boxes while not observing
            Arrays.copyOf(good, good.length+1),                         // a byte left over
        };
        for (byte[] r : bad) { cases++; if (BoxRecord.parse(r, r.length) == null) refused++; }
        byte[] version = good.clone(); version[0] = 2;
        cases++; if (BoxRecord.parse(version, version.length) == null) refused++;
        cases++; if (BoxRecord.parse(good, good.length-1) == null) refused++;
        cases++; if (BoxRecord.parse(null, 20) == null) refused++;
        cases++; if (BoxRecord.parse(good, good.length+5) == null) refused++;
        for (int size : new int[]{0, 14, 1025, 65535}) {
            cases++;
            try { BoxRecord.read(new DataInputStream(new ByteArrayInputStream(framed(good, size))), scratch); }
            catch (EOFException e) { throw new AssertionError("size "+size+" was read, not refused"); }
            catch (IOException e) { refused++; }
        }
        cases++;
        try { BoxRecord.read(new DataInputStream(new ByteArrayInputStream(framed(version, version.length))), scratch); }
        catch (IOException e) { refused++; }
        check(refused == cases, refused+" of "+cases+" malformed records refused");
        System.out.println("PASS "+cases+" malformed records refused");
    }
}
