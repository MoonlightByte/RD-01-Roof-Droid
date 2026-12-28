package org.rd01.copilot;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import java.io.File;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Pictures and silent videos of this tablet's own screen, for the owner's use.
 * Android asks for consent once; the grant then lasts until the app closes,
 * the screen locks or the notification's Stop is pressed. Files go to
 * Pictures/RD01 and Movies/RD01 on the tablet. Nothing is sent anywhere. */
public final class ScreenCapture extends Service {
    static final String ARM="org.rd01.copilot.CAPTURE_ARM", SHOT="org.rd01.copilot.CAPTURE_SHOT",
        RECORD="org.rd01.copilot.CAPTURE_RECORD", FINISH="org.rd01.copilot.CAPTURE_FINISH", END="org.rd01.copilot.CAPTURE_END";
    private static final String CHANNEL="rd01_capture";
    private static final int LIMIT_MS=10*60*1000;
    /** idle, ready, busy or recording. */
    static volatile String state="idle", note="";
    static volatile long since, serial;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private MediaRecorder recorder;
    private Uri recording;
    private File recordingFile;
    private ParcelFileDescriptor recordingFd;
    private int width, height, dpi;
    private final Runnable shotTimeout=()->finishShot(null);

    static String report() {
        long seconds="recording".equals(state)?(SystemClock.elapsedRealtime()-since)/1000:0;
        return "{\"state\":\""+state+"\",\"seconds\":"+seconds+",\"serial\":"+serial+",\"note\":\""+note+"\"}";
    }
    private static void tell(String text) { note=text; serial++; }
    static void refused() { tell("Screen capture was not allowed."); }

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action=intent==null?END:intent.getAction();
        if(END.equals(action)) { stopSelf(); return START_NOT_STICKY; }
        try {
            if(projection==null) {
                Intent grant=intent.getParcelableExtra("grant");
                if(grant==null) { stopSelf(); return START_NOT_STICKY; }
                width=intent.getIntExtra("width",1280)&~1; height=intent.getIntExtra("height",800)&~1; dpi=intent.getIntExtra("dpi",160);
                notice();
                projection=getSystemService(MediaProjectionManager.class).getMediaProjection(intent.getIntExtra("code",0),grant);
                if(projection==null) throw new IllegalStateException();
                projection.registerCallback(new MediaProjection.Callback() {
                    @Override public void onStop() { stopSelf(); }
                },ui);
                display=projection.createVirtualDisplay("RD01 screen",width,height,dpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,null,null,ui);
                state="ready";
            }
            if(SHOT.equals(action)) shot();
            else if(RECORD.equals(action)) record();
            else if(FINISH.equals(action)) finishRecording("");
        } catch(RuntimeException e) {
            tell("Screen capture could not start."); stopSelf();
        }
        return START_NOT_STICKY;
    }
    private void notice() {
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Screen capture",NotificationManager.IMPORTANCE_LOW));
        PendingIntent off=PendingIntent.getService(this,3,new Intent(this,ScreenCapture.class).setAction(END),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,CopilotActivity.class),PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_camera).setContentTitle("RD01 · Screen capture")
            .setContentText("Ready to take pictures or video of this screen.").setContentIntent(open)
            .setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,"Stop",off).build()).build();
        if(Build.VERSION.SDK_INT>=29) startForeground(31,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        else startForeground(31,n);
    }
    private static String stamp() { return new SimpleDateFormat("yyyyMMdd-HHmmss",Locale.US).format(new Date()); }

    // ---- one picture ----
    private void shot() {
        if(!"ready".equals(state)) return;
        state="busy";
        reader=ImageReader.newInstance(width,height,PixelFormat.RGBA_8888,2);
        reader.setOnImageAvailableListener(r->{
            Image image=null;
            try { image=r.acquireLatestImage(); } catch(RuntimeException ignored) {}
            if(image==null) return;
            Bitmap picture=null;
            try {
                Image.Plane plane=image.getPlanes()[0];
                int row=plane.getRowStride()/plane.getPixelStride();
                Bitmap wide=Bitmap.createBitmap(row,height,Bitmap.Config.ARGB_8888);
                wide.copyPixelsFromBuffer(plane.getBuffer());
                picture=row==width?wide:Bitmap.createBitmap(wide,0,0,width,height);
            } catch(RuntimeException ignored) {
            } finally { image.close(); }
            finishShot(picture);
        },ui);
        // The page hides its capture buttons first.
        ui.postDelayed(()->{ if(reader!=null&&display!=null) display.setSurface(reader.getSurface()); },350);
        ui.postDelayed(shotTimeout,4000);
    }
    private void finishShot(Bitmap picture) {
        if(reader==null) return;
        ui.removeCallbacks(shotTimeout);
        if(display!=null) display.setSurface(null);
        reader.setOnImageAvailableListener(null,null); reader.close(); reader=null;
        state="ready";
        if(picture==null) { tell("No picture was taken. Try again."); return; }
        new Thread(()->{
            String name="rd01-screen-"+stamp()+".png";
            boolean saved=false;
            try {
                if(Build.VERSION.SDK_INT>=29) {
                    ContentValues v=new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME,name); v.put(MediaStore.MediaColumns.MIME_TYPE,"image/png");
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH,"Pictures/RD01");
                    Uri uri=getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,v);
                    try(OutputStream out=getContentResolver().openOutputStream(uri)) { saved=picture.compress(Bitmap.CompressFormat.PNG,100,out); }
                    if(!saved) getContentResolver().delete(uri,null,null);
                } else {
                    try(OutputStream out=new java.io.FileOutputStream(new File(getExternalFilesDir("Pictures"),name))) {
                        saved=picture.compress(Bitmap.CompressFormat.PNG,100,out);
                    }
                }
            } catch(Exception ignored) {}
            tell(saved?"Picture saved in Pictures, RD01.":"The picture could not be saved.");
        },"RD01 screen picture").start();
    }

    // ---- video, no sound ----
    private void record() {
        if(!"ready".equals(state)) return;
        String name="rd01-screen-"+stamp()+".mp4";
        // The tablet's own size first. Some encoders only take standard sizes.
        int[][] sizes={{width,height},{1280,(Math.round(1280f*height/width)+8)&~15},{1280,720}};
        for(int[] size:sizes) {
            try {
                if(Build.VERSION.SDK_INT>=29) {
                    ContentValues v=new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME,name); v.put(MediaStore.MediaColumns.MIME_TYPE,"video/mp4");
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH,"Movies/RD01"); v.put(MediaStore.MediaColumns.IS_PENDING,1);
                    recording=getContentResolver().insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,v);
                    recordingFd=getContentResolver().openFileDescriptor(recording,"rw");
                } else recordingFile=new File(getExternalFilesDir("Movies"),name);
                recorder=new MediaRecorder();
                recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
                recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
                recorder.setVideoSize(size[0],size[1]);
                recorder.setVideoFrameRate(30);
                recorder.setVideoEncodingBitRate(8000000);
                recorder.setMaxDuration(LIMIT_MS);
                recorder.setOnInfoListener((r,what,extra)->{
                    if(what==MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) finishRecording(" Ten minute limit reached.");
                });
                recorder.setOnErrorListener((r,what,extra)->finishRecording(""));
                if(recordingFd!=null) recorder.setOutputFile(recordingFd.getFileDescriptor());
                else recorder.setOutputFile(recordingFile.getPath());
                recorder.prepare();
                display.resize(size[0],size[1],dpi);
                display.setSurface(recorder.getSurface());
                recorder.start();
                state="recording"; since=SystemClock.elapsedRealtime();
                return;
            } catch(Exception e) { discard(); }
        }
        tell("Video could not start on this tablet.");
    }
    private void discard() {
        if(recorder!=null) { try { recorder.reset(); } catch(RuntimeException ignored) {} recorder.release(); recorder=null; }
        if(display!=null) { display.setSurface(null); display.resize(width,height,dpi); }
        try { if(recordingFd!=null) recordingFd.close(); } catch(Exception ignored) {}
        recordingFd=null;
        if(recording!=null) { try { getContentResolver().delete(recording,null,null); } catch(RuntimeException ignored) {} recording=null; }
        if(recordingFile!=null) { recordingFile.delete(); recordingFile=null; }
    }
    private void finishRecording(String why) {
        if(recorder==null) return;
        boolean kept=true;
        try { recorder.stop(); } catch(RuntimeException e) { kept=false; }   // stopped before the first frame
        long seconds=(SystemClock.elapsedRealtime()-since)/1000;
        if(!kept) { discard(); state="ready"; tell("The video was too short to keep."); return; }
        recorder.release(); recorder=null;
        if(display!=null) { display.setSurface(null); display.resize(width,height,dpi); }
        try { if(recordingFd!=null) recordingFd.close(); } catch(Exception ignored) {}
        recordingFd=null;
        if(recording!=null) {
            ContentValues v=new ContentValues(); v.put(MediaStore.MediaColumns.IS_PENDING,0);
            try { getContentResolver().update(recording,v,null,null); } catch(RuntimeException ignored) {}
            recording=null;
        }
        recordingFile=null;
        state="ready";
        tell("Video saved in Movies, RD01. "+seconds+" seconds."+why);
    }

    @Override public void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        if(recorder!=null) finishRecording("");
        if(reader!=null) { reader.close(); reader=null; }
        if(display!=null) { display.release(); display=null; }
        if(projection!=null) { try { projection.stop(); } catch(RuntimeException ignored) {} projection=null; }
        state="idle";
        super.onDestroy();
    }
}
