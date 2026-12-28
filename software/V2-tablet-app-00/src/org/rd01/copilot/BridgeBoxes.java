package org.rd01.copilot;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.widget.FrameLayout;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/** Detection boxes over the native Bridge picture, drawn by Android.
 *  The page used to draw them, and on a software-drawn WebView every moved box repainted the
 *  whole screen. Here one small view sits between the picture and the page; the droid pushes each
 *  camera result on /api/vision and only this view is redrawn. Observations only: nothing here
 *  can command the droid. Networking is off the Activity and WebView threads. */
final class BridgeBoxes {
    private static final int TEXT = 0xfffff0d9, AMBER = 0xffffb125, PLATE = 0xd9031316;   // deck.css --text, --amber; style.css label plate
    private static final long STALE = 1300;                 // ms without a record: show nothing
    private final BoxTimeline timeline = new BoxTimeline();
    private BoxRecord selected;
    private boolean retry;
    private final Runnable align = () -> refresh(true);
    private synchronized void resetTimeline() {
        ui.removeCallbacks(align);
        retry=false; selected=null; timeline.clear(); shown=null;
    }
    private synchronized void refresh(boolean delayed) {
        if (delayed) retry=false;
        if (shown==null) return;
        BoxRecord match=live()?timeline.match(video.latestVideoSent()):null;
        if (match!=selected && (match==null || !match.sameBoxes(selected))) {
            changes++; view.postInvalidateOnAnimation();
        }
        selected=match;
        if (!retry && live() && timeline.pending()) {
            retry=true; ui.postDelayed(align,32);
        }
    }
    private synchronized BoxRecord forDraw() { return live()?selected:null; }
    private final FrameLayout frame;
    private final BridgeVideo video;
    private volatile boolean drawn;                         // boxes were on the glass at the last draw
    private final Overlay view;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile Reader reader;
    private volatile BoxRecord shown;
    private volatile long shownAt;
    private volatile boolean labels = true;
    private volatile long records, changes, failures;
    private long heartbeat, nextReport;
    private static long now() { return SystemClock.elapsedRealtime(); }

    BridgeBoxes(FrameLayout frame, BridgeVideo video) {
        this.frame = frame; this.video = video;
        view = new Overlay(frame.getContext());
        view.setVisibility(View.GONE);
        view.setClickable(false); view.setFocusable(false);
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        frame.addView(view, Math.min(1, frame.getChildCount()), new FrameLayout.LayoutParams(1,1));
    }
    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            if (now()-heartbeat > 1400) stop();
            else { refresh(false); ui.postDelayed(this,250); }
        }
    };
    /** Activity thread. Same rectangle, as fractions of the frame, that the picture was given. */
    synchronized void update(String origin, String token, double x, double y, double w, double h, boolean labels, String mode) {
        if (!(x>=0 && y>=0 && w>.05 && h>.05 && x+w<=1.002 && y+h<=1.002) ||
                token.length()<32 || frame.getWidth()==0 || frame.getHeight()==0) { stop(); return; }
        int fw=frame.getWidth(), fh=frame.getHeight();
        int left=(int)Math.round(fw*x), top=(int)Math.round(fh*y);
        int width=(int)Math.round(fw*w), height=(int)Math.round(fh*h);
        FrameLayout.LayoutParams old=(FrameLayout.LayoutParams)view.getLayoutParams();
        if (old.leftMargin!=left || old.topMargin!=top || old.width!=width || old.height!=height) {
            FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(width,height);
            p.leftMargin=left; p.topMargin=top;
            view.setLayoutParams(p);
        }
        if (this.labels != labels) { this.labels = labels; view.invalidate(); }
        heartbeat = now();
        if (heartbeat >= nextReport) {
            nextReport = heartbeat + 15000;
            android.util.Log.i("RD01Boxes", "records=" + records + " changes=" + changes +
                    " mode=" + mode + " failures=" + failures + " live=" + live() + " drawn=" + drawn);
        }
        if (view.getVisibility() != View.VISIBLE) {
            view.setVisibility(View.VISIBLE);
            ui.removeCallbacks(watchdog); ui.postDelayed(watchdog,500);
        }
        Reader r = reader;
        if (r == null || !r.mode.equals(mode) || !r.origin.equals(origin) || !r.token.equals(token)) {
            if (r != null) r.cancel();
            resetTimeline(); view.invalidate();
            reader = r = new Reader(origin, token, mode); r.start();
        }
    }
    synchronized void stop() {
        ui.removeCallbacks(watchdog);
        Reader r = reader; reader = null;
        if (r != null) r.cancel();
        resetTimeline(); drawn = false;
        view.setVisibility(View.GONE);
    }
    /** True while the droid's pushed results are arriving. */
    synchronized boolean live(String mode) { return reader != null && reader.mode.equals(mode) && live(); }
    boolean live() { return shown != null && now()-shownAt <= STALE; }
    /** For tests and diagnostics: records read, redraws asked for, failed connections, boxes in the
     *  last record, ms since it came (-1: none), whether boxes are on the glass, and the last
     *  record's published time (droid clock) and arrival time (this tablet's clock). */
    long[] status() {
        BoxRecord r = shown;
        return new long[]{records, changes, failures, r==null?0:r.count, r==null?-1:now()-shownAt, drawn?1:0,
            r==null?-1:r.published, r==null?-1:shownAt};
    }
    private synchronized void accept(Reader from, BoxRecord record) {
        if (from != reader) return;
        if (!live()) timeline.clear();
        shown = record; shownAt = now(); records++;
        timeline.put(record);
        refresh(false);
    }
    private synchronized void lost(Reader from) {
        if (from != reader) return;
        failures++;
        if (shown != null) { resetTimeline(); view.postInvalidate(); }
    }

    private final class Reader extends Thread {
        final String origin, token, mode;
        private volatile boolean cancelled;
        private volatile HttpURLConnection open;
        Reader(String origin, String token, String mode) { super("RD01 boxes"); this.mode = mode; this.origin = origin; this.token = token; setDaemon(true); }
        void cancel() {
            cancelled = true; interrupt();
            final HttpURLConnection c = open;
            if (c != null) new Thread(c::disconnect, "RD01 boxes close").start();
        }
        @Override public void run() {
            byte[] scratch = new byte[BoxRecord.MAX];
            while (!cancelled) {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection)new URL(origin+"/api/vision").openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setUseCaches(false); conn.setConnectTimeout(1500); conn.setReadTimeout(1500);
                    conn.setRequestProperty("Authorization","Bearer "+token);
                    conn.setRequestProperty("X-RD01-Scene",mode);
                    open = conn;
                    if (conn.getResponseCode() != 200 || (!"bridge".equals(mode) && !mode.equals(conn.getHeaderField("X-RD01-Scene"))) || !"boxes-stream-v1".equals(conn.getHeaderField("X-RD01-Vision")))
                        throw new java.io.IOException("No vision feed");
                    DataInputStream in = new DataInputStream(new BufferedInputStream(conn.getInputStream(), 2048));
                    while (!cancelled) accept(this, BoxRecord.read(in, scratch));
                } catch (Exception e) {
                    if (!cancelled) lost(this);
                } finally {
                    open = null;
                    if (conn != null) conn.disconnect();
                }
                // An older droid has no feed. Ask again slowly; the page keeps its own boxes meanwhile.
                try { if (!cancelled) Thread.sleep(2000); } catch (InterruptedException e) { return; }
            }
        }
    }

    private final class Overlay extends View {
        private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG), plate = new Paint(Paint.ANTI_ALIAS_FLAG),
            text = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF rect = new RectF();
        Overlay(Context context) {
            super(context);
            line.setStyle(Paint.Style.STROKE);
            plate.setStyle(Paint.Style.FILL); plate.setColor(PLATE);
            text.setLetterSpacing(.14f); text.setTextAlign(Paint.Align.CENTER);
        }
        @Override protected void onDraw(Canvas canvas) {
            BoxRecord r = forDraw();
            drawn = r != null;
            if (!drawn) return;
            int width = getWidth(), height = getHeight();
            // The page's sizes (style.css #boxes): 2 px lines, 6 px corners, labels of 1.25 u.
            float px = getResources().getDisplayMetrics().density, radius = 6*px;
            float size = 1.25f*Math.min(frame.getWidth()*.01f, frame.getHeight()*.016f);
            line.setStrokeWidth(2*px); text.setTextSize(size);
            for (int i = 0; i < r.count; i++) {
                int colour = r.warm[i] ? AMBER : TEXT;
                float left = r.box[i*4]*width, top = r.box[i*4+1]*height;
                float right = left+r.box[i*4+2]*width, bottom = top+r.box[i*4+3]*height;
                line.setColor(colour); line.setStrokeWidth(2*px);
                rect.set(left+px, top+px, right-px, bottom-px);
                canvas.drawRoundRect(rect, radius, radius, line);
                if (!labels) continue;
                String label = r.name[i].toUpperCase(Locale.ROOT);
                float half = text.measureText(label)/2+.7f*size, tall = 1.35f*size;
                float cx = Math.max(half+px, Math.min(width-half-px, (left+right)/2));
                float y = Math.min(bottom+6*px, height-tall-px);          // below the box, kept on the picture
                rect.set(cx-half, y, cx+half, y+tall);
                canvas.drawRoundRect(rect, radius, radius, plate);
                line.setStrokeWidth(px); canvas.drawRoundRect(rect, radius, radius, line);
                text.setColor(colour);
                canvas.drawText(label, cx, y+tall/2-(text.ascent()+text.descent())/2, text);
            }
        }
    }
}
