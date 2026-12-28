package org.rd01.copilot;
import android.Manifest;
import android.app.Activity;
import android.location.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.webkit.JavascriptInterface;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** Foreground fixes plus an opt-in recording service. Android can use network location when the tablet lacks GPS. */
final class TripLocation implements LocationListener {
    private final Activity host;
    private final SharedPreferences prefs;
    private final LocationManager lm;
    private static final String KEY="rd01.location.v1";
    private volatile Location fix;
    private volatile String state="Off";
    private volatile boolean visible;
    private volatile boolean listening;
    private String selected;
    private String provider(){return selected;}
    private String selectProvider(){
        if(lm==null)return null;
        if(lm.getProvider(LocationManager.GPS_PROVIDER)!=null)return LocationManager.GPS_PROVIDER;
        return lm.getProvider(LocationManager.NETWORK_PROVIDER)!=null?LocationManager.NETWORK_PROVIDER:null;
    }
    private String source(){
        return LocationManager.GPS_PROVIDER.equals(provider())?"GPS":provider()!=null?"Network":"Unavailable";
    }
    TripLocation(Activity a){
        host=a; prefs=a.getSharedPreferences("harbor",Context.MODE_PRIVATE);
        lm=(LocationManager)a.getSystemService(Context.LOCATION_SERVICE);
        selected=null;
    }
    private boolean allowed(){return host.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;}
    @JavascriptInterface public void enable(boolean yes){
        host.runOnUiThread(()->{
            if(!yes){
                host.stopService(new Intent(host,TripService.class));
                TripService.acknowledge(Long.MAX_VALUE);
            }
            prefs.edit().putBoolean("enabled",yes).apply();
            if(yes&&!allowed()){state="Permission needed";host.requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},42);}
            else update();
        });
    }
    void shown(boolean yes){visible=yes;TripService.cockpitVisible=yes;update();}
    @JavascriptInterface public String pending(){
        return visible&&allowed()&&prefs.getBoolean("enabled",false)?TripService.read():"[]";
    }
    @JavascriptInterface public void acknowledge(long stamp){TripService.acknowledge(stamp);}
    @JavascriptInterface public void record(boolean on){
        host.runOnUiThread(()->{
            if(!on){host.stopService(new Intent(host,TripService.class));return;}
            if(PhoneTripService.running||!visible||!allowed()||!prefs.getBoolean("enabled",false))return;
            if(Build.VERSION.SDK_INT>=33&&host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                host.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},43);return;
            }
            try{host.startForegroundService(new Intent(host,TripService.class));}
            catch(RuntimeException ex){TripService.issue="Could not start trip recording";}
        });
    }
    private void update(){
        boolean enabled=prefs.getBoolean("enabled",false);
        try{
            if(!visible||!enabled||!allowed()){
                if(listening)lm.removeUpdates(this);
                listening=false;fix=null;state=!enabled?"Off":!allowed()?"Precise permission needed":"Paused";return;
            }
            selected=selectProvider();
            String name=provider();
            if(name==null){state="Location unavailable";fix=null;return;}
            if(!listening){
                lm.requestLocationUpdates(name,2000L,0f,this,Looper.getMainLooper());
                listening=true;
            }
            if(!lm.isProviderEnabled(name)){state="Location off";fix=null;}
            else if(fix==null)state="Waiting for "+source();
        }catch(RuntimeException e){fix=null;state="Location unavailable";}
    }
    @Override public void onLocationChanged(Location l){if(visible&&listening&&l.hasAccuracy()){fix=new Location(l);state=source();}}
    @Override public void onProviderDisabled(String name){fix=null;state="Location off";}
    @Override public void onProviderEnabled(String name){state="Waiting for "+source();}
    @Override public void onStatusChanged(String name,int status,Bundle extras){}
    private long age(Location l){return (SystemClock.elapsedRealtimeNanos()-l.getElapsedRealtimeNanos())/1000000;}
    private boolean valid(Location l){return l!=null&&visible&&listening&&allowed()&&age(l)>=0&&age(l)<=8000&&l.hasAccuracy()&&l.getAccuracy()<=40;}
    static JSONObject point(Location l)throws Exception{return new JSONObject().put("x",Math.round((l.getLongitude()+117.54)*100000)).put("y",Math.round((34.045-l.getLatitude())*100000));}
    @JavascriptInterface public String read(){
        try {
            Location l=fix;
            JSONObject r=new JSONObject().put("enabled",prefs.getBoolean("enabled",false)).put("state",state).put("source",source());
            r.put("recording",TripService.running).put("canRecord",allowed()&&listening)
             .put("recordIssue",TripService.issue).put("hasGps",lm!=null&&lm.getProvider(LocationManager.GPS_PROVIDER)!=null);
            if(valid(l)){
                r.put("fix",point(l).put("age",age(l)).put("stamp",l.getElapsedRealtimeNanos()/1000000).put("precision",l.getAccuracy()).put("speed",l.hasSpeed()?l.getSpeed():JSONObject.NULL));
            } else if(l!=null)r.put("state",age(l)>8000?"Stale location":"Low accuracy");
            return r.toString();
        } catch(Exception e){return "{}";}
    }
    private SecretKey secret()throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(ks.containsAlias(KEY))return (SecretKey)ks.getKey(KEY,null);
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private JSONObject load()throws Exception{
        String raw=prefs.getString("places",null);
        if(raw==null)return new JSONObject();
        String[] a=raw.split("\\.");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,secret(),new GCMParameterSpec(128,Base64.decode(a[0],Base64.NO_WRAP)));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(a[1],Base64.NO_WRAP)),"UTF-8"));
    }
    @JavascriptInterface public synchronized String saved(){
        try{return load().toString();}catch(Exception e){return "null";}
    }
    @JavascriptInterface public synchronized String remember(String role,boolean remove){
        if(!role.matches("home|work|store|store2|plug|other"))return "Unknown place";
        try{
            Location l=fix;
            if(!remove&&(!valid(l)||(l.hasSpeed()&&l.getSpeed()>0.7f)))return "Wait for a fresh stationary location fix";
            return store(role,remove?null:point(l));
        }catch(Exception e){return "Place storage unavailable";}
    }
    @JavascriptInterface public synchronized String rememberPoint(String role,int x,int y){
        if(!visible||role==null||!role.matches("home|work|store|store2|plug|other")||x< -156000||y< -60500||x>=99000||y>=151500)return "Invalid point";
        try{return store(role,new JSONObject().put("x",x).put("y",y));}
        catch(Exception e){return "Place storage unavailable";}
    }
    private String store(String role,JSONObject p){
        try{
            JSONObject db=load();
            if(p==null)db.remove(role);else db.put(role,p);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,secret());
            String enc=Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(cipher.doFinal(db.toString().getBytes("UTF-8")),Base64.NO_WRAP);
            return prefs.edit().putString("places",enc).commit()?"OK":"Save failed";
        }catch(Exception e){return "Place storage unavailable";}
    }
    @JavascriptInterface public synchronized void forgetAll(){prefs.edit().remove("places").commit();}
}
