package org.rd01.copilot;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.location.*;
import android.os.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayDeque;

/** Explicit, visible trip recording. Only location samples cross a pause.
 * No WebView, camera, microphone, network or motor authority in this service.
 * The queue is in RAM and is consumed by the existing recorder on return. */
public final class TripService extends Service implements LocationListener {
    private static final String CHANNEL="rd01_trips", STOP="org.rd01.copilot.END_TRIPS";
    private static final ArrayDeque<JSONObject> pending=new ArrayDeque<>();
    private static final int LIMIT=10800;
    static volatile boolean running, cockpitVisible;
    static volatile String issue="";
    private LocationManager manager;
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null||STOP.equals(intent.getAction())){stopSelf();return START_NOT_STICKY;}
        try {
            if(checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED)
                throw new SecurityException();
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Trip recording",NotificationManager.IMPORTANCE_LOW));
            PendingIntent off=PendingIntent.getService(this,2,new Intent(this,TripService.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
            PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,CopilotActivity.class),PendingIntent.FLAG_IMMUTABLE);
            Notification notice=new Notification.Builder(this,CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("RD01 · Trip recording")
                .setContentText("Location is active. Open RD01 to review trips.").setContentIntent(open)
                .setOngoing(true).setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null,"Stop recording",off).build()).build();
            startForeground(27,notice);
            manager=getSystemService(LocationManager.class);
            String source=manager.isProviderEnabled(LocationManager.GPS_PROVIDER)
                ?LocationManager.GPS_PROVIDER:LocationManager.NETWORK_PROVIDER;
            if(!manager.isProviderEnabled(source))throw new IllegalStateException();
            manager.requestLocationUpdates(source,2000L,0f,this,Looper.getMainLooper());
            running=true;issue="";
        }catch(RuntimeException e){issue="Check location permissions and services";stopSelf();}
        return START_NOT_STICKY;
    }
    @Override public void onDestroy(){
        running=false;
        if(manager!=null)manager.removeUpdates(this);
        super.onDestroy();
    }
    @Override public void onLocationChanged(Location fix){
        if(!running||cockpitVisible||!fix.hasAccuracy()||fix.getAccuracy()>40)return;
        long stamp=fix.getElapsedRealtimeNanos()/1000000L;
        long age=SystemClock.elapsedRealtimeNanos()/1000000L-stamp;
        if(age<0||age>8000)return;
        try{
            JSONObject p=TripLocation.point(fix).put("age",age).put("stamp",stamp)
                .put("at",System.currentTimeMillis()-age).put("precision",fix.getAccuracy())
                .put("speed",fix.hasSpeed()?fix.getSpeed():JSONObject.NULL);
            synchronized(pending){
                if(!pending.isEmpty()&&pending.getLast().optLong("stamp")>=stamp)return;
                if(pending.size()>=LIMIT)pending.removeFirst();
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
    @Override public void onProviderDisabled(String provider){issue="Location off";}
    @Override public void onProviderEnabled(String provider){issue="";}
    @Override public void onStatusChanged(String name,int status,Bundle extra){}
}
