import java.io.*;
import org.rd01.link.GpsWire;
import org.rd01.link.GpsWire.*;
public class WireTest {
    static byte[] encode(long seq,Fix fix,long now)throws Exception{
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        GpsWire.respond(new DataOutputStream(bytes),seq,fix,now);return bytes.toByteArray();
    }
    static Sample decode(byte[] raw,long seq,Sample prev)throws Exception{
        return GpsWire.receive(new DataInputStream(new ByteArrayInputStream(raw)),seq,5000000,prev);
    }
    static void reject(byte[] raw,long seq,Sample prev)throws Exception{
        try{decode(raw,seq,prev);throw new AssertionError("Accepted corrupted frame");}
        catch(IOException expected){}
    }
    static Fix fix(long stamp,double lat,double lon,float acc){
        return new Fix(stamp,1720000000000L,lat,lon,acc,Float.NaN,Float.NaN,Double.NaN);
    }
    public static void main(String[] args)throws Exception{
        Fix first=new Fix(10000,1720000000000L,34,-117,4.75f,13,45,122);
        byte[] raw=encode(1,first,10200);
        Sample s=decode(raw,1,null);
        assert s.fresh(5007800)&&!s.fresh(5007801);
        assert s.fix.lat==34&&s.fix.lon==-117&&s.fix.speed==13&&s.fix.course==45&&s.fix.altitude==122;
        assert decode(encode(2,first,10400),2,s)==s;
        reject(raw,2,null);
        reject(encode(2,fix(9999,0,0,7),10500),2,s);
        reject(java.util.Arrays.copyOf(raw,raw.length-1),1,s);
        raw[0]^=1;reject(raw,1,null);
        for(Fix f:new Fix[]{null,fix(11001,0,0,4),fix(1,0,0,4),fix(9000,91,0,4),
            fix(9000,0,-181,4),fix(9000,Double.NaN,0,4),fix(9000,34,-117,41),fix(9000,34,-117,0)}){
            assert decode(encode(3,f,11000),3,s).fix==null;
        }
        assert decode(encode(4,fix(12000,0,0,40),12000),4,s).fix!=null;
        System.out.println("PASS sequence, range, accuracy, partial records, optional fields, independent clocks, age and repeat expiry");
    }
}
