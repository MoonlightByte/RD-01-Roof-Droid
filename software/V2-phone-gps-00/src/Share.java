package org.rd01.gps;
import android.app.*;
import android.bluetooth.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.location.*;
import android.os.*;
import java.io.*;
import java.util.concurrent.*;
import org.rd01.link.GpsWire;

public final class Share extends Service implements LocationListener {
    static volatile String peer="",status="Ready",quality="No fix yet";
    static volatile long replies=0,lastFix=0;
    static volatile boolean running,linked;
    private volatile boolean closing;
    private volatile GpsWire.Fix latest;
    private volatile BluetoothServerSocket server;
    private volatile BluetoothSocket client;
    private final ScheduledExecutorService timeout=Executors.newSingleThreadScheduledExecutor();
    private LocationManager locations;
    private static void close(Closeable c){try{if(c!=null)c.close();}catch(IOException ignored){}}
    @Override public IBinder onBind(Intent i){return null;}
    @Override public void onLocationChanged(Location l){
        if(closing||!l.hasAccuracy()||l.isMock())return;
        long t=l.getElapsedRealtimeNanos()/1000000;
        if(t<=lastFix)return;
        latest=new GpsWire.Fix(t,l.getTime(),l.getLatitude(),l.getLongitude(),l.getAccuracy(),
            l.hasSpeed()?l.getSpeed():Float.NaN,l.hasBearing()?l.getBearing():Float.NaN,
            l.hasAltitude()?l.getAltitude():Double.NaN);
        lastFix=t;
        quality="±"+(int)Math.ceil(l.getAccuracy())+" m";
    }
    @Override public void onProviderDisabled(String s){latest=null;lastFix=0;quality="Location off";}
    @Override public void onProviderEnabled(String s){quality="Finding satellites";}
    @Override public int onStartCommand(Intent i,int flags,int start){
        if(i==null||"STOP".equals(i.getAction())){stopSelf();return START_NOT_STICKY;}
        if(running)return START_NOT_STICKY;
        peer=i.getStringExtra("peer");
        if(!BluetoothAdapter.checkBluetoothAddress(peer)){stopSelf();return START_NOT_STICKY;}
        try{
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("gps","GPS sharing",NotificationManager.IMPORTANCE_LOW));
            PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,Share.class).setAction("STOP"),PendingIntent.FLAG_IMMUTABLE);
            PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,Main.class),PendingIntent.FLAG_IMMUTABLE);
            Notification n=new Notification.Builder(this,"gps").setSmallIcon(R.drawable.beacon)
                .setContentTitle("RD01 GPS sharing is on").setContentText("Only your selected tablet can receive fixes.")
                .setContentIntent(open).setOngoing(true).setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .addAction(new Notification.Action.Builder(null,"Stop sharing",stop).build()).build();
            startForeground(1,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION|ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            locations=getSystemService(LocationManager.class);
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER,1000,0f,this,Looper.getMainLooper());
            status="Waiting for tablet";quality="Finding satellites";replies=lastFix=0;running=true;
            new Thread(this::serve,"RD01 GPS sender").start();
        }catch(RuntimeException e){status="Check location and Nearby devices permissions";stopSelf();}
        return START_NOT_STICKY;
    }
    private void serve(){
        BluetoothAdapter adapter=getSystemService(BluetoothManager.class).getAdapter();
        while(!closing){
            try{
                if(!adapter.isEnabled()){status="Turn on Bluetooth";pause();continue;}
                try(BluetoothServerSocket socket=adapter.listenUsingRfcommWithServiceRecord("RD01 Phone GPS",GpsWire.SERVICE)){
                    server=socket;
                    if(closing)break;
                    status="Waiting for tablet";
                    while(!closing){
                        try(BluetoothSocket s=socket.accept()){
                            client=s;
                            if(closing)break;
                            BluetoothDevice d=s.getRemoteDevice();
                            if(!peer.equals(d.getAddress())||d.getBondState()!=BluetoothDevice.BOND_BONDED)continue;
                            linked=true;status="Tablet connected";
                            DataInputStream in=new DataInputStream(new BufferedInputStream(s.getInputStream()));
                            DataOutputStream out=new DataOutputStream(new BufferedOutputStream(s.getOutputStream()));
                            long last=-1;
                            while(!closing){
                                ScheduledFuture<?> watchdog=timeout.schedule(()->close(s),8,TimeUnit.SECONDS);
                                try{
                                    long seq=GpsWire.query(in);
                                    if(seq<=last)break;
                                    last=seq;
                                    GpsWire.respond(out,seq,latest,SystemClock.elapsedRealtime());
                                    replies++;
                                }finally{watchdog.cancel(false);}
                            }
                        }finally{client=null;linked=false;}
                    }
                }
            }catch(IOException|RuntimeException e){
                if(!closing){status="Reconnecting";pause();}
            }finally{server=null;}
        }
    }
    private static void pause(){try{Thread.sleep(1300);}catch(InterruptedException ignored){Thread.currentThread().interrupt();}}
    @Override public void onDestroy(){
        closing=true;running=linked=false;latest=null;lastFix=0;
        if(locations!=null)locations.removeUpdates(this);
        close(client);close(server);timeout.shutdownNow();stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
