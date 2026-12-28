package org.rd01.copilot;

/** Match two Pi timestamps, never the tablet wall clock. These are publication
 * and send times, not sensor exposure times. Never delay a picture for a box. */
final class BoxTimeline {
    private final BoxRecord[] recent = new BoxRecord[8];
    private int next;
    private boolean pending;
    void clear() { java.util.Arrays.fill(recent, null); next=0; pending=false; }
    void put(BoxRecord record) {
        if (!record.observing || record.count==0) { clear(); return; }
        recent[next]=record;
        next=(next+1)%recent.length;
    }
    boolean pending() { return pending; }
    BoxRecord match(long posted) {
        pending=false;
        if (posted<0) return null;
        BoxRecord best=null;
        int distance=351;
        for (int i=1; i<=recent.length; ++i) {
            BoxRecord record=recent[(next+recent.length-i)%recent.length];
            if (record==null) break;
            int delta=(int)(posted-record.published); // modular u32
            if (delta < -25) { if (delta>=-350) pending=true; continue; }
            if (Math.abs(delta)<distance) { best=record; distance=Math.abs(delta); }
        }
        return best;
    }
}
