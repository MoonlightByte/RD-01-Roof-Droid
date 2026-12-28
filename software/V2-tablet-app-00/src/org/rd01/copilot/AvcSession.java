package org.rd01.copilot;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.media.MediaCodec;
import android.media.MediaFormat;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.view.PixelCopy;
import android.view.SurfaceView;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;

/** H.264 from the station's /api/video/units straight into the tablet's decoder, which draws on
 * the Bridge surface itself: no bitmap, no canvas and no WebView in the picture's path.
 *
 * One thread reads the network and hands whole pictures to the decoder; the decoder calls back
 * on its own thread when a picture is ready, and it goes to the screen at once. Nothing is
 * queued in between. A late picture is still decoded, because the pictures after it build on
 * it, but it is not shown. A picture that is missing, or that the decoder has no room for,
 * makes the pictures after it wait for the next key picture (AvcGate).
 *
 * Any failure sets over, never failed: BridgeVideo retries the decoder. */
final class AvcSession extends VideoFeed {
    /** The station sends keep-alives while the camera changes hands; give up after this long. */
    static final int START_LIMIT = 12000;
    private static final long TICK = 50000;              // decoder timestamps: one per picture, microseconds
    private final String origin, token;
    private final int rate;
    private final SurfaceView view;
    private final AvcGate gate = new AvcGate();
    private final Object lock = new Object();
    private final ArrayDeque<Integer> free = new ArrayDeque<>();   // input buffers the decoder has offered
    // What is known about each picture given to the decoder, by its counter.
    private final int[] noteSent = new int[64], noteSequence = new int[64];
    private final long[] noteQueued = new long[64], noteArrived = new long[64];
    private MediaCodec codec;                             // guarded by lock, as are the next four
    private boolean running;
    private HandlerThread thread;
    private Handler handler;
    private HttpURLConnection connection;
    private Bitmap scratch;
    private final RenderWindow renders=new RenderWindow();
    private long previousArrival;
    private int previousSend;
    private long counter, ageSum, decodeSum, windowPosts, worstAge;
    private void sampleDelay(){
        ageSum+=age;decodeSum+=decode;worstAge=Math.max(worstAge,age);
        if(++windowPosts==100){
            android.util.Log.i("RD01Timing","posts=100 meanAgeMs="+ageSum/100+" maxAgeMs="+worstAge+
                    " meanDecodeMs="+decodeSum/100+" staleTotal="+stale+" dropTotal="+dropped);
            ageSum=decodeSum=windowPosts=worstAge=0;
        }
    }
    private volatile long dropped;
    volatile String decoder = "";
    volatile int width, height;
    private static long now() { return SystemClock.elapsedRealtime(); }

    AvcSession(String origin, String token, int rate, SurfaceView view, long offset) {
        this.origin = origin; this.token = token; this.rate = rate; this.view = view;
        this.offset = offset;
    }
    @Override void start() { new Thread(this::read, "RD01 AVC input").start(); }
    @Override long replaced() { return dropped; }
    @Override String codec() { return "avc"; }

    private void end() { over = true; cancel(); }

    @Override void cancel() {
        MediaCodec c; HandlerThread t; final HttpURLConnection h; boolean wasRunning;
        synchronized (lock) {
            closed = true;
            c = codec; codec = null; wasRunning = running; running = false;
            t = thread; thread = null; handler = null;
            h = connection; connection = null;
            free.clear();
            lock.notifyAll();
        }
        // The decoder must be off the surface before the surface goes, so this part is not deferred.
        if (c != null) {
            if (wasRunning) try { c.stop(); } catch (RuntimeException e) { /* already stopped or in error */ }
            try { c.release(); } catch (RuntimeException e) { /* nothing more to free */ }
        }
        if (t != null) t.quitSafely();
        // Closing a socket is network work: not on the caller's (often the main) thread.
        if (h != null) new Thread(h::disconnect, "RD01 AVC close").start();
    }

    private void read() {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(origin + "/api/video/units").openConnection();
            synchronized (lock) { if (closed) return; connection = conn; }
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false); conn.setConnectTimeout(1500); conn.setReadTimeout(1200);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setRequestProperty("X-RD01-Trial", String.valueOf(rate));
            conn.setRequestProperty("X-RD01-Pace", "0");
            // An older station, a station that is not parked or one with the trial switched off answers
            // here, before the camera has changed hands and before the surface has been touched.
            if (conn.getResponseCode() != 200 || !"avc-units-v1".equals(conn.getHeaderField("X-RD01-Video")))
                throw new IOException("H.264 not offered");
            // The encoder needs a second or more to start: have the decoder made by then.
            prepare();
            try (DataInputStream in = new DataInputStream(new BufferedInputStream(conn.getInputStream(), 65536))) {
                AvcPacket p = new AvcPacket();
                long opened = now();
                boolean begun = false;
                while (!closed) {
                    if (!p.read(in)) {
                        if (received == 0 && now() - opened > START_LIMIT) throw new IOException("Encoder did not start");
                        continue;
                    }
                    p.arrived = now(); received++; bytes += p.size + AvcPacket.HEADER;
                    if(previousArrival>0 && p.arrived-previousArrival>200)
                        android.util.Log.i("RD01Arrival","receiveGapMs="+(p.arrived-previousArrival)+
                            " sendGapMs="+(p.sent-previousSend)+" transitMs="+FrameMailbox.age(p.arrived+offset,p.sent));
                    previousArrival=p.arrived;previousSend=p.sent;
                    if (gate.offer(p.sequence, p.key) == AvcGate.WAIT) { dropped++; continue; }
                    if (!begun) { begin(p); begun = true; }
                    if (!queue(p)) { gate.lost(); dropped++; }
                }
            }
        } catch (IOException | RuntimeException e) {
            if (!closed) end();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void prepare() throws IOException {
        MediaCodec c = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        HandlerThread t = new HandlerThread("RD01 AVC output");
        t.start();
        Handler h = new Handler(t.getLooper());
        c.setCallback(callback, h);
        // Both callbacks run on the output thread. The timestamp is Android's
        // reported surface render time, independent of listener delivery lag.
        try{
            c.setOnFrameRenderedListener((decoder,pts,nano)->{
                if(closed||pts<0||pts%TICK!=0)return;
                String detail=renders.render(pts/TICK,nano);
                if(detail!=null)android.util.Log.i("RD01Render",detail);
            },h);
        }catch(RuntimeException unavailable){android.util.Log.i("RD01Render","Timing unavailable");}
        synchronized (lock) {
            if (!closed) { codec = c; thread = t; handler = h; decoder = c.getName(); return; }
        }
        c.release(); t.quitSafely();
    }

    /** Starts the decoder on the first key picture, with that picture's own parameter sets. */
    private void begin(AvcPacket p) throws IOException {
        byte[] sps = p.sps(), pps = p.pps();
        int[] size = AvcPacket.dimensions(sps);
        if (size == null) size = new int[]{1280, 720};       // the decoder reads the set itself and reports the size
        if (size[0] > 1920 || size[1] > 1080 || size[0] * 9 != size[1] * 16) throw new IOException("Unrecognized picture dimensions");
        MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size[0], size[1]);
        format.setByteBuffer("csd-0", ByteBuffer.wrap(sps));
        format.setByteBuffer("csd-1", ByteBuffer.wrap(pps));
        format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, AvcPacket.MAX);
        format.setInteger(MediaFormat.KEY_PRIORITY, 0);                       // real time
        if (Build.VERSION.SDK_INT >= 30) format.setInteger(MediaFormat.KEY_LOW_LATENCY, 1);
        synchronized (lock) {
            if (closed || codec == null) return;
            codec.configure(format, view.getHolder().getSurface(), null, 0);
            codec.start();
            running = true;
        }
        width = size[0]; height = size[1];
    }

    /** Hands one picture to the decoder. False if the decoder had no room within one picture period.
     * The first picture waits longer: a decoder that has just started has offered no room yet, and
     * losing the first key picture would cost every picture up to the next one. */
    private boolean queue(AvcPacket p) {
        try {
            synchronized (lock) {
                long deadline = now() + (counter == 0 ? 1000 : 45);
                while (!closed && running && free.isEmpty()) {
                    long left = deadline - now();
                    if (left <= 0) return false;
                    try { lock.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return false; }
                }
                if (closed || !running) return true;
                int index = free.poll();
                ByteBuffer buffer = codec.getInputBuffer(index);
                if (buffer == null || buffer.capacity() < p.size) {
                    codec.queueInputBuffer(index, 0, 0, counter * TICK, 0);     // hand the buffer back unused
                    return false;
                }
                buffer.clear();
                buffer.put(p.data, 0, p.size);
                int slot = (int) (counter & 63);
                noteSent[slot] = p.sent; noteSequence[slot] = p.sequence; noteArrived[slot] = p.arrived; noteQueued[slot] = now();
                codec.queueInputBuffer(index, 0, p.size, counter * TICK, p.key ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0);
                counter++;
                return true;
            }
        } catch (IllegalStateException e) {                                     // the decoder has failed
            if (!closed) end();
            return true;
        }
    }

    private final MediaCodec.Callback callback = new MediaCodec.Callback() {
        @Override public void onInputBufferAvailable(MediaCodec c, int index) {
            synchronized (lock) {
                if (closed || codec != c) return;
                free.add(index);
                lock.notifyAll();
            }
        }
        @Override public void onOutputBufferAvailable(MediaCodec c, int index, MediaCodec.BufferInfo info) {
            try { show(c, index, info); }
            catch (IllegalStateException e) { if (!closed) end(); }     // the decoder has stopped or failed
        }
        private void show(MediaCodec c, int index, MediaCodec.BufferInfo info) {
            long ready = now(), posted;
            int slot = (int) (info.presentationTimeUs / TICK & 63);
            int sentAt, number; long queuedAt, arrivedAt;
            synchronized (lock) {
                if (closed || codec != c) return;
                sentAt = noteSent[slot]; number = noteSequence[slot]; queuedAt = noteQueued[slot]; arrivedAt = noteArrived[slot];
                boolean picture = (info.flags & (MediaCodec.BUFFER_FLAG_END_OF_STREAM | MediaCodec.BUFFER_FLAG_CODEC_CONFIG)) == 0;
                // Decoded so that later pictures can be, but too old to be worth showing.
                boolean fresh = picture && AvcGate.fresh(FrameMailbox.age(ready + offset, sentAt));
                // Straight to the surface, for the next refresh: the time given is "now", not a schedule.
                if (fresh) {
                    long nano=System.nanoTime();
                    renders.posted(info.presentationTimeUs/TICK,nano,Math.max(0,FrameMailbox.age(ready+offset,sentAt)));
                    c.releaseOutputBuffer(index,nano);
                }
                else c.releaseOutputBuffer(index, false);
                if (!fresh) { if (picture) stale++; return; }
                posted = now();
            }
            posted(posted, Math.max(0, FrameMailbox.age(posted + offset, sentAt)), sentAt, number,
                ready - queuedAt, posted - ready, queuedAt - arrivedAt);
            sampleDelay();
            if (wantSample) sample();
        }
        @Override public void onOutputFormatChanged(MediaCodec c, MediaFormat format) {
            int w = format.getInteger(MediaFormat.KEY_WIDTH), h = format.getInteger(MediaFormat.KEY_HEIGHT);
            if (format.containsKey("crop-left") && format.containsKey("crop-right")) w = format.getInteger("crop-right") + 1 - format.getInteger("crop-left");
            if (format.containsKey("crop-top") && format.containsKey("crop-bottom")) h = format.getInteger("crop-bottom") + 1 - format.getInteger("crop-top");
            if (w < 1 || h < 1 || w > 1920 || h > 1080 || w * 9 != h * 16) { end(); return; }
            width = w; height = h;
        }
        @Override public void onError(MediaCodec c, MediaCodec.CodecException e) { if (!closed) end(); }
    };

    /** Coarse colours for the page's trip observations: a 160 x 90 copy of what is on the surface. */
    private void sample() {
        final Handler h; final Bitmap copy;
        synchronized (lock) {
            if (closed || handler == null) return;
            h = handler;
            if (scratch == null) scratch = Bitmap.createBitmap(160, 90, Bitmap.Config.ARGB_8888);
            copy = scratch;
        }
        wantSample = false;
        try {
            PixelCopy.request(view, copy, result -> {
                if (result != PixelCopy.SUCCESS || closed) return;
                synchronized (preview) { new Canvas(preview).drawBitmap(copy, 0f, 0f, null); sampled = now(); }
            }, h);
        } catch (IllegalArgumentException e) { /* the surface has just gone */ }
    }
}
