package org.rd01.gps;

import android.Manifest;
import android.app.*;
import android.bluetooth.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.location.LocationManager;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.util.*;

public final class Main extends Activity {
    private static final int ICE=0xff80defe,WHITE=0xfff0f7ff,MUTED=0xffa2bed2,AMBER=0xffffba45;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private LinearLayout stack;
    private TextView title,detail,quality,count,pick,hint;
    private Button action;
    private SharedPreferences prefs;
    private BluetoothAdapter bt;
    private int dp(int n){return (int)(n*getResources().getDisplayMetrics().density+.5);}
    private GradientDrawable tile(int color){
        GradientDrawable bg=new GradientDrawable();bg.setColor(color);bg.setCornerRadius(dp(14));return bg;
    }
    private TextView label(String s,int size,int color,int gap){
        TextView v=new TextView(this);v.setText(s);v.setTextColor(color);v.setTextSize(size);
        v.setPadding(0,dp(gap),0,0);stack.addView(v);return v;
    }
    private Button button(String s,int fg,int bg){
        Button b=new Button(this);b.setText(s);b.setTextColor(fg);b.setTextSize(17);b.setAllCaps(false);
        b.setBackground(tile(bg));b.setMinHeight(dp(56));
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(14);stack.addView(b,lp);
        return b;
    }
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        bt=getSystemService(BluetoothManager.class).getAdapter();
        prefs=getSharedPreferences("link",MODE_PRIVATE);
        ScrollView root=new ScrollView(this);root.setFillViewport(true);
        root.setOnApplyWindowInsetsListener((v,w)->{
            Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            v.setPadding(i.left,i.top,i.right,i.bottom);return w;
        });
        stack=new LinearLayout(this);stack.setOrientation(LinearLayout.VERTICAL);
        stack.setPadding(dp(24),dp(20),dp(24),dp(24));root.addView(stack);
        label("RD01   /   NAVIGATION",14,ICE,2).setLetterSpacing(.12f);
        label("Phone GPS",36,WHITE,7).setTypeface(Typeface.DEFAULT_BOLD);
        label("Send your position directly to Co-pilot over Bluetooth.",16,MUTED,6);
        title=label("",24,ICE,30);title.setTypeface(Typeface.DEFAULT_BOLD);
        detail=label("",15,MUTED,6);
        quality=label("",25,WHITE,18);
        count=label("",14,MUTED,4);
        label("PAIRED TABLET",13,ICE,26).setLetterSpacing(.09f);
        pick=button("Choose tablet",WHITE,0xff143147);
        pick.setOnClickListener(v->choose());
        action=button("Start sharing",0xff061422,AMBER);
        action.setOnClickListener(v->{
            if(Share.running){stopService(new Intent(this,Share.class));hint.setText("Sharing stopped.");return;}
            start();
        });
        hint=label("Pair the tablet once, then select Phone GPS in Maps.",15,MUTED,16);
        button("Bluetooth settings",ICE,0xff0c2537).setOnClickListener(v->startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)));
        label("No internet or location history. Sharing continues with the screen locked. Stop here or in the notification.",14,MUTED,17);
        setContentView(root);
    }
    private boolean has(String p){return checkSelfPermission(p)==PackageManager.PERMISSION_GRANTED;}
    private boolean bluetooth(){
        if(!has(Manifest.permission.BLUETOOTH_CONNECT)){
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT},10);return false;
        }
        if(bt==null||!bt.isEnabled()){hint.setText("Turn on Bluetooth in settings.");return false;}
        return true;
    }
    private void choose(){
        if(Share.running||!bluetooth())return;
        List<BluetoothDevice> list=new ArrayList<>(bt.getBondedDevices());
        if(list.isEmpty()){hint.setText("Pair a tablet in Bluetooth settings first.");return;}
        String[] names=new String[list.size()];
        for(int i=0;i<names.length;i++){
            BluetoothDevice d=list.get(i);names[i]=d.getName()+"  ·  "+d.getAddress().substring(12);
        }
        new AlertDialog.Builder(this).setTitle("Only share GPS with").setItems(names,(dialog,which)->{
            prefs.edit().putString("device",list.get(which).getAddress()).putString("name",names[which]).apply();
            hint.setText("Tap Start sharing to allow this tablet.");render();
        }).setNegativeButton("Cancel",null).show();
    }
    private void start(){
        if(!bluetooth())return;
        String peer=prefs.getString("device","");
        if(peer.isEmpty()||bt.getRemoteDevice(peer).getBondState()!=BluetoothDevice.BOND_BONDED){choose();return;}
        if(!has(Manifest.permission.ACCESS_FINE_LOCATION)){
            requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},11);return;
        }
        if(Build.VERSION.SDK_INT>=33&&!has(Manifest.permission.POST_NOTIFICATIONS)){
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},12);return;
        }
        if(!getSystemService(LocationManager.class).isProviderEnabled(LocationManager.GPS_PROVIDER)){
            hint.setText("Turn on Location, then start sharing.");startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));return;
        }
        startForegroundService(new Intent(this,Share.class).putExtra("peer",peer));
        hint.setText("On the tablet, open Maps and tap Phone GPS.");
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(results.length==0||!has(code==10?Manifest.permission.BLUETOOTH_CONNECT:code==11?Manifest.permission.ACCESS_FINE_LOCATION:Manifest.permission.POST_NOTIFICATIONS)){
            hint.setText("Allow Nearby devices, precise location and notifications in app settings.");return;
        }
        if(code==10)choose();else start();
    }
    private void render(){
        boolean active=Share.running;
        title.setText(active?Share.status:"Sharing off");
        title.setTextColor(active&&Share.linked?0xff74edc9:ICE);
        detail.setText(active?"GPS  /  One update per second":"Position stays on this phone");
        long age=SystemClock.elapsedRealtime()-Share.lastFix;
        quality.setText(!active?"—":Share.lastFix==0?Share.quality:age>8000?"Waiting for GPS":Share.quality+"  ·  "+age/1000+" s old");
        count.setText(active?Share.replies+" replies to tablet":"Ready when you are");
        action.setText(active?"Stop sharing":"Start sharing");
        pick.setEnabled(!active);pick.setText(prefs.getString("name","Choose tablet"));
    }
    private final Runnable tick=new Runnable(){public void run(){render();ui.postDelayed(this,500);}};
    @Override protected void onResume(){super.onResume();tick.run();}
    @Override protected void onPause(){ui.removeCallbacks(tick);super.onPause();}
}
