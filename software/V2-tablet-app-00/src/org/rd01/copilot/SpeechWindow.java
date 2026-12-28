package org.rd01.copilot;

import java.util.Arrays;

/** Rolling mono PCM for offline address dictation. No per-block shifts when
 * the microphone has been open for minutes before a spoken request. */
final class SpeechWindow {
    private final short[] ring;
    private int count, end;
    SpeechWindow(int samples) { ring=new short[samples]; }
    int size() { return count; }
    void append(short[] data,int n) {
        int first=Math.min(n,ring.length-end);
        System.arraycopy(data,0,ring,end,first);
        System.arraycopy(data,first,ring,0,n-first);
        end=(end+n)%ring.length;
        count=Math.min(count+n,ring.length);
    }
    private void reverse(int first,int last) {
        while(first<last) {
            short item=ring[first];
            ring[first++]=ring[last];
            ring[last--]=item;
        }
    }
    // Rotate only on dictation. Reuse the same PCM storage, even after
    // minutes of listening. The next append replaces the oldest samples.
    short[] ordered() {
        if(count<ring.length || end==0)return ring;
        reverse(0,end-1);
        reverse(end,count-1);
        reverse(0,count-1);
        end=0;
        return ring;
    }
    void clear() { Arrays.fill(ring,0,count,(short)0); count=end=0; }
}
