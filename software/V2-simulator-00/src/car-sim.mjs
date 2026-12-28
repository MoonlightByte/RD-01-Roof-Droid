// SIMULATED car and OBD dongle for the car link (V2-tablet-ui-00/host/carlink.mjs).
// Nothing here is measured from a real BMW i3 or a real dongle. It only answers the three reads
// the car link makes, in the byte layout the community list describes, so the logic can be tried.
const GEAR_BYTE={P:8,R:7,N:6,D:5};
const DONGLE={address:'00:04:3E:51:D0:01',name:'OBDLink MX+ 51D0'};

const ranges={torque_nm:[-40,40],steering_rate:[-1800,1800],adapter_v:[6,18],air_c:[-50,70],circuit_bar:[0,300],steering_deg:[-720,720],soc_pct:[0,100],battery_c:[-50,100],
  odometer_mi:[0,1e7],energy_kwh:[0,1e8],consumption_wh_mi:[0,5000]};
export class SimCar {
  extra={torque_nm:0,steering_rate:0,adapter_v:14.6,air_c:14,circuit_bar:0,steering_deg:0,soc_pct:72,battery_c:24,odometer_mi:40000,energy_kwh:9500,
    consumption_wh_mi:240,charging:false,battery_fault:false};
  telemetry(base){
    if(base.link!=='ok'||base.age_ms==null||base.age_ms>=1500)return {...base,simulated:true};
    const fields={...base,simulated:true,indicator:this.indicator,...this.extra};
    for(const name of ['soc','odometer_mi','energy_kwh']){
      fields[name+'_verified']=true;fields[name+'_age_ms']=base.age_ms;
    }
    return fields;
  }
  constructor(clock){
    this.clock=clock;
    Object.assign(this,{awake:true,gear:'D',indicator:'off',speed_kph:0,driver_door:false,locked:false,plugged:true,radio:true,pairingUntil:-Infinity,bonded:false});
  }
  set(changes){
    for(const [k,v] of Object.entries(changes)){
      if(Object.hasOwn(ranges,k)){
        const [min,max]=ranges[k];
        if(!Number.isFinite(v)||v<min||v>max)throw Error('Invalid simulated '+k);
        this.extra[k]=v;
      }else if(k==='charging'||k==='battery_fault')this.extra[k]=v===true;
      else if(k==='gear'){if(!Object.hasOwn(GEAR_BYTE,v))throw Error('Unknown gear');this.gear=v;}
      else if(k==='indicator'&&['left','right','off'].includes(v))this.indicator=v;
      else if(k==='speed_kph')this.speed_kph=Math.max(0,Math.min(200,Number(v)));
      else if(['awake','driver_door','passenger_door','rear_driver_door','rear_passenger_door','bonnet','boot','locked','plugged','radio','bonded'].includes(k))this[k]=Boolean(v);
    }
  }
  /** The dongle's Connect button: pairing is open for two minutes. */
  pressButton(){this.pairingUntil=this.clock()+120000;}
  state(){return {...this.extra,awake:this.awake,gear:this.gear,indicator:this.indicator,speed_kph:this.speed_kph,driver_door:this.driver_door,locked:this.locked,plugged:this.plugged,radio:this.radio,bonded:this.bonded,pairing_open:this.clock()<this.pairingUntil};}
  // ---- what the droid's Bluetooth would do -------------------------------------------
  bluetooth={
    available:async()=>this.radio,
    scan:async()=>{
      const found=[{address:'5C:F3:70:9A:11:22',name:'Somebody\'s headphones',rssi:-78}];
      if(this.plugged&&this.clock()<this.pairingUntil)found.unshift({...DONGLE,rssi:-52});
      return found;
    },
    pair:async address=>{
      if(address!==DONGLE.address)throw Error('That device is not an OBD dongle');
      if(!this.plugged||this.clock()>=this.pairingUntil)throw Error('Press the Connect button on the dongle, then try again');
      this.bonded=true;this.pairingUntil=-Infinity;
    },
    forget:async()=>{this.bonded=false;},
  };
  dongle={simulated:true,
    request:async(address,module,identifier)=>{
      if(!this.radio)throw Error('The droid\'s Bluetooth radio is off');
      if(!this.plugged||!this.bonded||address!==DONGLE.address)throw Error('Dongle not reachable');
      if(!this.awake)return null;
      const key=module+':'+identifier;
      if(key==='1A:DEDD')return Uint8Array.of(GEAR_BYTE[this.gear]);
      if(key==='60:D107'){const v=Math.round(this.speed_kph*10);return Uint8Array.of(v>>8,v&255);}
      if(key==='56:DCDD')return Uint8Array.of(...['driver_door','passenger_door','rear_driver_door','rear_passenger_door','bonnet','boot'].map(d=>this[d]?1:0),0,this.locked?2:3);
      return null;
    },
  };
}
