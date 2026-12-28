package org.rd01.copilot;
import java.nio.ByteBuffer;

public final class BoxTimelineTest {
    private static BoxRecord sample(int time) {
        byte[] r=new byte[25];
        r[0]=r[1]=r[14]=r[20]=r[22]=1;
        ByteBuffer.wrap(r).putInt(6,time);
        return BoxRecord.parse(r,r.length);
    }
    public static void main(String[] args) {
        BoxTimeline q=new BoxTimeline();
        BoxRecord a=sample(100), b=sample(190);
        q.put(a);q.put(b);
        assert q.match(130)==a && q.pending();
        assert q.match(165)==b && !q.pending();
        assert q.match(540)==b && q.match(541)==null && q.match(-1)==null;
        q.put(sample(-15));assert q.match(10).published==0xfffffff1L;
        q.clear();assert q.match(10)==null;
        for (int i=0;i<9;i++) q.put(sample(i*100));
        assert q.match(0)==null;
        byte[] empty=new byte[15];empty[0]=1;
        q.put(BoxRecord.parse(empty,15));assert q.match(800)==null;
        System.out.println("PASS matched timestamps, expiry, wrap, bounded history and clear");
    }
}
