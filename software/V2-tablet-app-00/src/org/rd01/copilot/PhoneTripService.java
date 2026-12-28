package org.rd01.copilot;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import org.rd01.link.GpsWire;
import android.os.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayDeque;

/** The selected phone stays connected across a pause only while a visible
 * trip session exists. Never opens a second socket or starts on boot. */
public final class PhoneTripService extends Service {
    private static final String CHANNEL="rd01_phone_trips", STOP="org.rd01.copilot.END_PHONE_TRIPS";
    private static final ArrayDeque<JSONObject> pending=new ArrayDeque<>();
    static volatile boolean running;
    static volatile String issue="";
    static volatile PhoneGps client;
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int id){
        if(intent==null||STOP.equals(intent.getAction())||client==null||TripService.running){
            stopSelf();return START_NOT_STICKY;
        }
        try {
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Phone trips",NotificationManager.IMPORTANCE_LOW));
            if(!nm.areNotificationsEnabled()||nm.getNotificationChannel(CHANNEL).getImportance()==NotificationManager.IMPORTANCE_NONE)
                throw new IllegalStateException();
            PendingIntent off=PendingIntent.getService(this,3,new Intent(this,PhoneTripService.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
            PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,CopilotActivity.class),PendingIntent.FLAG_IMMUTABLE);
            Notification n=new Notification.Builder(this,CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("RD01 · Phone GPS trips")
                .setContentText("Recording locally from your paired phone.").setContentIntent(open)
                .setOngoing(true).setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null,"Stop recording",off).build()).build();
            startForeground(28,n);
            running=true;issue="";client.refresh();
        }catch(RuntimeException e){issue="Check Bluetooth and notification permissions";stopSelf();}
        return START_NOT_STICKY;
    }
    @Override public void onDestroy(){
        running=false;
        if(client!=null)client.refresh();
        super.onDestroy();
    }
    static void offer(GpsWire.Sample sample){
        long now=SystemClock.elapsedRealtime();
        if(sample==null||!sample.fresh(now))return;
        GpsWire.Fix fix=sample.fix;
        long age=now-sample.measuredAt;
        try{
            JSONObject p=new JSONObject().put("age",age).put("stamp",fix.stamp)
                .put("at",System.currentTimeMillis()-age).put("precision",fix.accuracy)
                .put("x",Math.round((fix.lon+117.54)*100000)).put("y",Math.round((34.045-fix.lat)*100000));
            if(Float.isFinite(fix.speed))p.put("speed",fix.speed);
            synchronized(pending){
                if(!running||!pending.isEmpty()&&pending.getLast().optLong("stamp")>=fix.stamp)return;
                if(pending.size()>=10800)pending.removeFirst();
                pending.addLast(p);
            }
        }catch(Exception ignored){}
    }
    static String read(){
        synchronized(pending){
            if(pending.isEmpty())return "[]";
            JSONArray array=new JSONArray();
            for(JSONObject row:pending){array.put(row);if(array.length()>=256)break;}
            return array.toString();
        }
    }
    static void acknowledge(long stamp){
        synchronized(pending){
            while(!pending.isEmpty()&&pending.getFirst().optLong("stamp")<=stamp)pending.removeFirst();
        }
    }
}
