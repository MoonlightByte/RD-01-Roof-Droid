package org.rd01.copilot;

import android.Manifest;
import android.app.*;
import android.bluetooth.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.provider.Settings;
import android.util.Log;
import android.webkit.JavascriptInterface;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONObject;
import org.rd01.link.GpsWire;

/** One opt-in GPS source. Navigation and optional trips share one session. */
final class PhoneGps {
    private static final String TAG="RD01Gps";
    private final Activity activity;
    private final BluetoothAdapter adapter;
    private final SharedPreferences settings;
    private final ScheduledExecutorService timers=Executors.newSingleThreadScheduledExecutor();
    private volatile boolean visible;
    private volatile Session session;
    private volatile String selected;
    private boolean choosing,needed;
    private volatile int pollMs=2000;
    // Keep the choice across sessions. Outside navigation, release the shared radio.
    @JavascriptInterface public void navigating(boolean on,boolean guiding){
        activity.runOnUiThread(()->{
            int next=guiding?1000:2000;
            if(on&&(!needed||next!=pollMs))Log.i(TAG,"GPS intervalMs="+next);
            pollMs=next;
            Session s=session;
            if(s!=null)s.wake();
            if(needed==on)return;
            needed=on;shown(visible);
        });
    }
    PhoneGps(Activity host){
        activity=host;
        PhoneTripService.client=this;
        adapter=host.getSystemService(BluetoothManager.class).getAdapter();
        settings=host.getSharedPreferences("phone-gps",Context.MODE_PRIVATE);
        selected=settings.getString("device","");
    }
    private boolean allowed(){
        return Build.VERSION.SDK_INT<31||activity.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;
    }
    private static void close(BluetoothSocket s){try{if(s!=null)s.close();}catch(IOException ignored){}}
    void shown(boolean show){
        visible=show;
        boolean want=(show&&needed)||recording();
        if(want&&session!=null&&allowed())return;
        Session old=session;session=null;
        if(old!=null){old.stop();Log.i(TAG,"GPS reader paused");}
        if(want&&adapter!=null&&allowed()&&!selected.isEmpty()){
            Session next=new Session(selected);
            session=next;
            new Thread(next,"RD01 phone GPS").start();
        }
    }
    private boolean recording(){return PhoneTripService.running&&PhoneTripService.client==this;}
    void refresh(){shown(visible);}
    void destroy(){
        if(PhoneTripService.client==this){
            PhoneTripService.client=null;
            activity.stopService(new Intent(activity,PhoneTripService.class));
        }
        shown(false);timers.shutdownNow();
    }
    @JavascriptInterface public String pending(){return visible?PhoneTripService.read():"[]";}
    @JavascriptInterface public void acknowledge(long stamp){PhoneTripService.acknowledge(stamp);}
    @JavascriptInterface public void record(boolean on){
        activity.runOnUiThread(()->{
            Intent i=new Intent(activity,PhoneTripService.class);
            if(!on){activity.stopService(i);return;}
            if(!visible||selected.isEmpty()||TripService.running||!allowed())return;
            if(Build.VERSION.SDK_INT>=33&&activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},73);return;
            }
            try{activity.startForegroundService(i);}
            catch(RuntimeException ex){PhoneTripService.issue="Unable to start phone trips";}
        });
    }
    private void select(String address){
        boolean resume=visible;
        activity.stopService(new Intent(activity,PhoneTripService.class));
        PhoneTripService.running=false;
        shown(false);
        selected=address;settings.edit().putString("device",address).apply();
        shown(resume);
    }
    @JavascriptInterface public void off(){activity.runOnUiThread(()->select(""));}
    @JavascriptInterface public void choose(){activity.runOnUiThread(this::picker);}
    void permissionResult(boolean yes){if(yes)picker();}
    private void picker(){
        if(activity.isFinishing()||activity.isDestroyed()||adapter==null||choosing)return;
        if(!allowed()){
            activity.requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT},72);
            return;
        }
        boolean enabled=adapter.isEnabled();
        List<BluetoothDevice> peers=enabled?new ArrayList<>(adapter.getBondedDevices()):new ArrayList<>();
        List<String> labels=new ArrayList<>();
        for(BluetoothDevice d:peers){
            String key=d.getAddress();
            labels.add((key.equals(selected)?"✓  ":"")+d.getName()+"  ·  "+key.substring(12));
        }
        labels.add(enabled?"Pair a phone in Bluetooth settings":"Turn Bluetooth on in settings");
        if(!selected.isEmpty())labels.add("Disconnect phone GPS");
        choosing=true;
        new AlertDialog.Builder(activity).setTitle("Phone GPS  /  Select your paired phone")
            .setItems(labels.toArray(new String[0]),(dialog,index)->{
                if(index<peers.size())select(peers.get(index).getAddress());
                else if(index==peers.size())activity.startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));
                else select("");
            }).setNegativeButton("Cancel",null).setOnDismissListener(dialog->choosing=false).show();
    }
    @JavascriptInterface public String read(){
        try{
            JSONObject json=new JSONObject().put("enabled",!selected.isEmpty())
                .put("recording",recording()).put("issue",PhoneTripService.issue);
            Session s=session;
            if(!visible||s==null)return json.put("state",!allowed()?"Permission needed":"Paused").toString();
            GpsWire.Sample sample=s.sample;
            long now=SystemClock.elapsedRealtime();
            String state=s.state;
            if(sample!=null){
                state=sample.state;
                if(sample.fresh(now)){
                    GpsWire.Fix f=sample.fix;
                    JSONObject p=new JSONObject().put("x",Math.round((f.lon+117.54)*100000))
                        .put("y",Math.round((34.045-f.lat)*100000)).put("stamp",f.stamp)
                        .put("age",now-sample.measuredAt).put("precision",f.accuracy);
                    if(Float.isFinite(f.speed))p.put("speed",f.speed);
                    if(Float.isFinite(f.course))p.put("course",f.course);
                    if(Double.isFinite(f.altitude))p.put("altitude",f.altitude);
                    json.put("fix",p);
                }else if(sample.fix!=null)state="Fix expired";
            }
            return json.put("state",state).toString();
        }catch(Exception e){return "{\"enabled\":true,\"state\":\"Unavailable\"}";}
    }
    private final class Session implements Runnable {
        private final String address;
        volatile String state="Connecting";
        volatile GpsWire.Sample sample;
        volatile BluetoothSocket socket;
        private volatile Thread worker;
        Session(String address){this.address=address;}
        boolean active(){return session==this&&(visible||recording());}
        synchronized void wake(){notifyAll();}
        // Switching to guidance must interrupt a stationary wait immediately.
        synchronized void waitForPoll(long start,int idle) throws InterruptedException {
            while(active()){
                long remaining=(pollMs==1000?1000:idle)-(SystemClock.elapsedRealtime()-start);
                if(remaining<=0)return;
                wait(remaining);
            }
        }
        void stop(){
            sample=null;
            if(worker!=null)worker.interrupt();
            final BluetoothSocket open=socket;
            if(open!=null)new Thread(()->close(open),"GPS close").start();
        }
        private void exchange(BluetoothDevice d)throws IOException,InterruptedException{
            try(BluetoothSocket s=d.createRfcommSocketToServiceRecord(GpsWire.SERVICE)){
                socket=s;
                if(!active())return;
                ScheduledFuture<?> timeout=timers.schedule(()->close(s),12,TimeUnit.SECONDS);
                try{s.connect();}finally{timeout.cancel(false);}
                if(!active())return;
                DataOutputStream out=new DataOutputStream(new BufferedOutputStream(s.getOutputStream()));
                DataInputStream in=new DataInputStream(new BufferedInputStream(s.getInputStream()));
                state="Connected";
                long seq=0;
                GpsCadence cadence=new GpsCadence();
                int previous=0;
                while(active()){
                    long start=SystemClock.elapsedRealtime();
                    timeout=timers.schedule(()->close(s),4,TimeUnit.SECONDS);
                    try{
                        GpsWire.request(out,++seq);
                        GpsWire.Sample result=GpsWire.receive(in,seq,start,sample);
                        if(!active())return;
                        sample=result;
                        if(recording()&&!visible)PhoneTripService.offer(result);
                        if(seq==1||seq%15==0)Log.i(TAG,"replies="+seq+" state="+result.state+
                            " fresh="+result.fresh(SystemClock.elapsedRealtime())+" rttMs="+(SystemClock.elapsedRealtime()-start));
                    }finally{timeout.cancel(false);}
                    GpsWire.Sample received=sample;
                    if(received==null||!active())return;
                    int idle=cadence.next(received,SystemClock.elapsedRealtime());
                    int period=pollMs==1000?1000:idle;
                    if(period!=previous)Log.i(TAG,"GPS request periodMs="+period);
                    previous=period;
                    waitForPoll(start,idle);
                }
            }finally{socket=null;sample=null;}
        }
        @Override public void run(){
            worker=Thread.currentThread();
            int delay=1;
            while(active()){
                try{
                    if(!allowed()){state="Permission needed";return;}
                    BluetoothDevice d=adapter.getRemoteDevice(address);
                    if(!adapter.isEnabled())state="Bluetooth off";
                    else if(d.getBondState()!=BluetoothDevice.BOND_BONDED)state="Pair phone again";
                    else{state="Connecting";exchange(d);}
                }catch(InterruptedException e){return;}
                catch(IOException|RuntimeException ex){
                    if(!active())return;
                    if("Connected".equals(state))delay=1;
                    state="Reconnecting";Log.i(TAG,"Link lost. Retrying in "+delay+" s");
                }
                try{Thread.sleep(delay*1000L);}catch(InterruptedException e){return;}
                delay=Math.min(8,delay*2);
            }
        }
    }
}
