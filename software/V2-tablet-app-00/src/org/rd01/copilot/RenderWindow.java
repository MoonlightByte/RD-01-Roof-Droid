package org.rd01.copilot;

import java.util.Arrays;

/** Fixed storage. Match Android's delayed, sometimes batched surface callbacks
 * by presentation timestamp. Never infer a dropped frame from callback count. */
final class RenderWindow {
    private final long[] keys=new long[64],post=new long[64];
    private final int[] sent=new int[64],ages=new int[100];
    private int size,late,peak;
    private long last;
    RenderWindow(){Arrays.fill(keys,-1);}
    void posted(long index,long nano,int age){
        int slot=(int)(index&63);
        keys[slot]=index;post[slot]=nano;sent[slot]=age;
    }
    String render(long index,long nano){
        int slot=(int)(index&63);
        if(index<0||keys[slot]!=index||nano<=last||nano<post[slot])return null;
        keys[slot]=-1;
        long elapsed=(nano-post[slot])/1000000L;
        if(elapsed>3000)return null;
        if(last>0){
            int gap=(int)((nano-last)/1000000L);
            if(gap>200)late++;
            peak=Math.max(peak,gap);
        }
        last=nano;
        ages[size++]=sent[slot]+(int)elapsed;
        if(size<100)return null;
        Arrays.sort(ages);
        String out="renders=100 p50Ms="+ages[49]+" p95Ms="+ages[94]+" peakMs="+ages[99]+
            " gapMs="+peak+" gapsOver200="+late;
        size=late=peak=0;
        return out;
    }
}
