package org.rd01.copilot;

import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.FrameLayout;
import org.json.JSONArray;

/** One decoder surface shared by Bridge, Vision, previews and camera games.
 * Network and codec work happens off the UI thread. A lost stream retries
 * H.264 with bounded backoff. A missing camera is never shown as live. */
final class BridgeVideo implements SurfaceHolder.Callback {
    private final FrameLayout frame;
    private final SurfaceView surface;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile VideoFeed current;
    private boolean available, copying;
    private long heartbeat, retryAt;
    private int delay=300;
    private VideoFeed counted;
    private long staleSeen;
    private volatile long lateAt;
    private static long now() { return SystemClock.elapsedRealtime(); }
    BridgeVideo(FrameLayout frame) {
        this.frame = frame;
        surface = new SurfaceView(frame.getContext());
        surface.setVisibility(View.GONE);
        surface.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        // Keep the 720p buffer independent of the Bridge card dimensions.
        // On this tablet Android can scale the layer during composition.
        if ("onn8Core".equalsIgnoreCase(android.os.Build.DEVICE))
            surface.getHolder().setFixedSize(1280,720);
        surface.getHolder().addCallback(this);
        frame.addView(surface, 0, new FrameLayout.LayoutParams(1,1));
    }
    @Override public void surfaceCreated(SurfaceHolder h) { available = true; }
    @Override public void surfaceChanged(SurfaceHolder h, int format, int width, int height) {}
    @Override public void surfaceDestroyed(SurfaceHolder h) { available=false;stop(); }
    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            if (now()-heartbeat > 1400) stop();
            else ui.postDelayed(this,500);
        }
    };
    void stop() {
        ui.removeCallbacks(watchdog);
        VideoFeed s = current;
        current = null;
        retryAt=0;delay=300;
        if (s != null) s.cancel();
        surface.setVisibility(View.GONE);
    }
    void update(String origin, String token, double x, double y, double w, double h, long piNow) {
        if (!(x>=0 && y>=0 && w>.01 && h>.01 && x+w<=1.002 && y+h<=1.002) ||
                token.length()<32 || frame.getWidth()==0 || frame.getHeight()==0) { stop(); return; }
        int fw=frame.getWidth(), fh=frame.getHeight();
        int left=(int)Math.round(fw*x), top=(int)Math.round(fh*y);
        int width=(int)Math.round(fw*w), height=(int)Math.round(fh*h);
        FrameLayout.LayoutParams old=(FrameLayout.LayoutParams)surface.getLayoutParams();
        if (old.leftMargin!=left || old.topMargin!=top || old.width!=width || old.height!=height) {
            FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(width,height);
            p.leftMargin=left; p.topMargin=top;
            surface.setLayoutParams(p);
        }
        heartbeat=now();
        if (surface.getVisibility()!=View.VISIBLE) {
            surface.setVisibility(View.VISIBLE);
            ui.removeCallbacks(watchdog);
            ui.postDelayed(watchdog,500);
        }
        if (!available) return;
        VideoFeed s=current;
        if (s!=counted) { counted=s; staleSeen=0; }
        if (s!=null && s.stale>staleSeen) { staleSeen=s.stale; lateAt=heartbeat; }
        // A previously working stream gets one immediate retry. Failed
        // handshakes back off. Never replay an action or wait for stale video.
        if(s!=null && (s.over || s.closed || (s.last!=0 && heartbeat-s.last>750))){
            current=null;
            s.cancel();
            if(s.drawn>=20){retryAt=0;delay=300;}
            else {retryAt=heartbeat+delay;delay=Math.min(3000,delay*2);}
            s=null;
        }
        if(s!=null){
            s.offset=piNow-heartbeat;
            if(s.drawn>=20)delay=300;
            return;
        }
        if(heartbeat<retryAt)return;
        current=s=new AvcSession(origin,token,4,surface,piNow-heartbeat);
        s.start();
    }
    boolean starting() {
        VideoFeed s=current;
        return s==null || s.over || (s.last==0 && now()-s.started<AvcSession.START_LIMIT+2500);
    }
    /** Pictures reached the tablet in the last few seconds but were too old to show as live. */
    boolean late() { return lateAt!=0 && now()-lateAt<8000; }
    /** Empty until the decoder has a fresh picture. */
    String codec() {
        VideoFeed s=current;
        return s==null || s.closed || s.last==0 ? "" : s.codec();
    }
    String status() {
        VideoFeed s=current;
        if (s==null || s.closed || s.over) return "";
        synchronized (s) {
            if (s.last==0) return "";
            JSONArray data=new JSONArray().put(s.sequence & 0xffffffffL).put(now()-s.last).put(s.received)
                .put(s.drawn).put(s.bytes).put(s.replaced()).put(s.stale).put(s.age)
                .put(s.decode).put(s.render).put(s.started).put(s.sent & 0xffffffffL);
            // Keep actual post gaps even when JS consumes several posts per poll.
            for (int i=0;i<s.used;i++) data.put(s.timings[i]);
            s.used=0;
            return data.toString();
        }
    }
    long latestVideoSent() {
        VideoFeed s=current;
        if (s==null || s.closed) return -1;
        synchronized (s) {
            if (s.last==0 || now()-s.last>350) return -1;
            return s.sent & 0xffffffffL;
        }
    }
    // Only requested for an active trip's coarse colour observations.
    String sample(double x,double y,double w,double h) {
        VideoFeed s=current;
        if (s==null || !(x>=0 && y>=0 && w>0 && h>0 && x+w<=1.001 && y+h<=1.001)) return "";
        s.wantSample=true;
        synchronized(s.preview) {
            if (s.sampled==0 || now()-s.sampled>900) return "";
            JSONArray data = new JSONArray();
            for (int j=0;j<6;j++) for(int i=0;i<10;i++) {
                int pixel=s.preview.getPixel(Math.min(159,(int)((x+w*(i+.5)/10)*160)),
                    Math.min(89,(int)((y+h*(j+.5)/6)*90)));
                data.put((pixel>>16)&255).put((pixel>>8)&255).put(pixel&255).put(255);
            }
            return data.toString();
        }
    }
    /** Only a requested still crosses from the decoder into a full-size bitmap. */
    void capture(java.util.function.Consumer<byte[]> result) {
        VideoFeed session=current;
        if(copying || session==null || latestVideoSent()<0 || !available){result.accept(null);return;}
        copying=true;
        Bitmap still=Bitmap.createBitmap(1280,720,Bitmap.Config.ARGB_8888);
        try{
            android.view.PixelCopy.request(surface,still,code->{
                if(code!=android.view.PixelCopy.SUCCESS || session!=current || session.closed){
                    copying=false;still.recycle();result.accept(null);return;
                }
                new Thread(()->{
                    byte[] data=null;
                    try(java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream()){
                        if(still.compress(Bitmap.CompressFormat.PNG,100,out))data=out.toByteArray();
                    }catch(java.io.IOException|RuntimeException ignored){ /* report below */ }
                    finally{still.recycle();}
                    final byte[] png=data;
                    ui.post(()->{copying=false;result.accept(png);});
                },"RD01 still").start();
            },ui);
        }catch(IllegalArgumentException e){copying=false;still.recycle();result.accept(null);}
    }
}
