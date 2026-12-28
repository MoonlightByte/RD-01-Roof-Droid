package org.rd01.link;

import java.io.*;
import java.util.UUID;

/** Fixed-size challenge/reply over a paired, authenticated RFCOMM socket. No wall clock comparison. */
public final class GpsWire {
    public static final UUID SERVICE=UUID.fromString("64c4a980-1bb7-41e0-9591-24370d11cafd");
    public static final long TTL=8000;
    private static final int VERSION=0x52444701;
    private GpsWire(){}
    public static final class Fix {
        public final long stamp,utc;
        public final double lat,lon,altitude;
        public final float accuracy,speed,course;
        public Fix(long stamp,long utc,double lat,double lon,float accuracy,float speed,float course,double altitude){
            this.stamp=stamp;this.utc=utc;this.lat=lat;this.lon=lon;this.accuracy=accuracy;
            this.speed=speed;this.course=course;this.altitude=altitude;
        }
        public boolean valid(){
            return stamp>0 && utc>0 && Math.abs(lat)<=90 && Math.abs(lon)<=180 && accuracy>0 && accuracy<=40
                && (Float.isNaN(speed)||speed>=0&&speed<=600)
                && (Float.isNaN(course)||course>=0&&course<360)
                && (Double.isNaN(altitude)||Math.abs(altitude)<100000);
        }
    }
    public static void request(DataOutputStream out,long seq)throws IOException{
        out.writeInt(VERSION);out.writeLong(seq);out.flush();
    }
    public static long query(DataInputStream in)throws IOException{
        if(in.readInt()!=VERSION)throw new IOException("Unknown protocol");
        return in.readLong();
    }
    public static void respond(DataOutputStream out,long seq,Fix f,long now)throws IOException{
        out.writeInt(VERSION);out.writeLong(seq);
        if(f==null||now<f.stamp||now-f.stamp>TTL)out.writeByte(0);
        else if(!f.valid())out.writeByte(2);
        else{
            out.writeByte(1);out.writeLong(f.stamp);out.writeLong(f.utc);out.writeLong(now-f.stamp);
            out.writeDouble(f.lat);out.writeDouble(f.lon);out.writeFloat(f.accuracy);
            out.writeFloat(f.speed);out.writeFloat(f.course);out.writeDouble(f.altitude);
        }
        out.flush();
    }
    public static final class Sample {
        public final Fix fix;
        public final long measuredAt;
        public final String state;
        private Sample(Fix fix,long measuredAt,String state){this.fix=fix;this.measuredAt=measuredAt;this.state=state;}
        public boolean fresh(long now){return fix!=null&&now>=measuredAt&&now-measuredAt<=TTL;}
    }
    public static Sample receive(DataInputStream in,long seq,long requestAt,Sample previous)throws IOException{
        if(query(in)!=seq)throw new IOException("Out of order reply");
        int code=in.readUnsignedByte();
        if(code==0||code==2)return new Sample(null,0,code==0?"Waiting for GPS":"Low accuracy");
        if(code!=1)throw new IOException("Invalid status");
        long stamp=in.readLong(),utc=in.readLong(),age=in.readLong();
        Fix f=new Fix(stamp,utc,in.readDouble(),in.readDouble(),in.readFloat(),in.readFloat(),in.readFloat(),in.readDouble());
        if(!f.valid()||age<0||age>TTL)throw new IOException("Invalid fix");
        // Count the entire round trip as additional age, including time blocked on a read.
        long measured=requestAt-age;
        if(previous!=null&&previous.fix!=null){
            if(stamp<previous.fix.stamp)throw new IOException("Reordered fix");
            if(stamp==previous.fix.stamp)return previous;
        }
        return new Sample(f,measured,"GPS live");
    }
}
