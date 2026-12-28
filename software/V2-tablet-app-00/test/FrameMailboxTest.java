package org.rd01.copilot;

import java.io.*;
import java.util.IdentityHashMap;

public final class FrameMailboxTest {
    private static DataInputStream packet(int length) throws Exception {
        ByteArrayOutputStream data=new ByteArrayOutputStream();
        DataOutputStream out=new DataOutputStream(data);
        out.writeInt(length);out.writeInt(-1);out.writeInt(-10);
        out.write(new byte[]{-1,-40,-1,-39});
        return new DataInputStream(new ByteArrayInputStream(data.toByteArray()));
    }
    public static void main(String[] args) throws Exception {
        FrameMailbox queue=new FrameMailbox();
        FrameMailbox.Packet writer=new FrameMailbox.Packet(), reader=new FrameMailbox.Packet();
        writer.read(packet(4));
        assert FrameMailbox.age(3,writer.sent)==13;
        for(int n:new int[]{0,2,5,Integer.MAX_VALUE,-1}){
            try { writer.read(packet(n));throw new AssertionError("invalid packet accepted"); }
            catch(IOException expected) {}
        }
        IdentityHashMap<byte[],Boolean> owners=new IdentityHashMap<>();
        int held=0,consumed=0;
        for(int i=1;i<=576000;i++){
            owners.put(writer.jpeg,true);
            writer.sequence=i;
            writer=queue.publish(writer);
            assert writer!=reader;
            assert reader.sequence==held;
            // Deliberately hold the decoder for 19 of every 100 submissions.
            if(i%100<81){
                reader=queue.latest(reader);consumed++;
                assert reader.sequence==i;
                held=i;
            }
        }
        assert owners.size()==3 && held==576000 && queue.replaced==576000-consumed;
        queue.close(); assert queue.latest(reader)==null;
        SpeechWindow w=new SpeechWindow(5);
        w.append(new short[]{1,2,3,4},4);
        short[] storage=w.ordered();
        w.append(new short[]{5,6,7},3);
        assert java.util.Arrays.equals(w.ordered(),new short[]{3,4,5,6,7});
        assert storage==w.ordered();
        w.append(new short[]{8},1);assert java.util.Arrays.equals(w.ordered(),new short[]{4,5,6,7,8});
        w.clear();assert w.size()==0;
        assert java.util.Arrays.equals(w.ordered(),new short[5]);
        System.out.println("PASS rolling address audio order and reset");
        System.out.println("PASS 576000 simulated publications, 3 buffers, "+queue.replaced+" superseded, no FIFO catch-up, wrap and framing");
    }
}
