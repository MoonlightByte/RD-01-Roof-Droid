package org.rd01.copilot;

import java.io.*;
import org.rd01.link.GpsWire;

public class GpsCadenceTest {
    static GpsWire.Sample read(long stamp,float speed) throws IOException {
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        GpsWire.respond(new DataOutputStream(bytes),1,new GpsWire.Fix(stamp,100,0,0,10,speed,0,0),stamp);
        return GpsWire.receive(new DataInputStream(new ByteArrayInputStream(bytes.toByteArray())),1,stamp,null);
    }
    public static void main(String[] args) throws Exception {
        GpsCadence c=new GpsCadence();
        assert c.next(read(100,0),100)==2000;
        assert c.next(read(101,0),101)==2000;
        assert c.next(read(101,0),102)==2000;
        assert c.next(read(102,0),103)==4000;
        assert c.next(read(103,3),104)==2000;
        assert c.next(read(104,0),105)==2000;
        assert c.next(read(105,Float.NaN),106)==2000;
        assert c.next(read(106,0),4000)==2000;
        assert c.next(read(107,0),9200)==2000;
        System.out.println("PASS stationary, duplicate, moving, unknown and stale fixes");
    }
}
