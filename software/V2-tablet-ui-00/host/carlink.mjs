// Read-only BMW i3 adapter. Physical readings remain provisional until the installation
// is validated. Only the simulated car can participate in the virtual motion trials.
import {decode,VehicleFeed,reads} from './vehicle-feed.mjs';
export {decode,GEARS,DOORS} from './vehicle-feed.mjs';
export const READS=Object.fromEntries(['gear','speed','doors'].map(k=>[k,{module:reads[k].slice(0,2),identifier:reads[k].slice(2)}]));
/** What the car is doing, in the droid's terms. Unknown stays null. */
export function carState(v){
  if(!v||!v.gear)return null;
  if(v.gear==='P')return v.speed_kph===0?'parked':null;
  if(!Number.isFinite(v.speed_kph))return null;
  return v.speed_kph<1?'stopped':v.gear==='R'?'reversing':'moving';
}

export class CarLink {
  constructor({clock,bluetooth,dongle,saved=null,adaptive=false,save=()=>{},log=()=>{},routes=null}){
    Object.assign(this,{clock,bluetooth,dongle,save,log,routes});
    this.focused=dongle.vehicleFeed===true;this.feed=new VehicleFeed(routes);this.paused=false;
    this.recentDrive=-Infinity;
    this.adaptive=adaptive;this.nextPoll=0;this.misses=0;this.revision=0;
    this.paired=saved;this.found=[];this.busy=null;this.error=null;this.lastTest=null;
    this.link=saved?'connecting':'not_set_up';this.values=null;this.at=-Infinity;this.polling=false;
  }
  async readAll(device=this.paired){
    const out={};
    for(const [name,r] of Object.entries(READS)){
      const bytes=await this.dongle.request(device.address,r.module,r.identifier);
      if(this.paired!==device)return null;
      if(bytes===null)return null;                       // dongle is there, car is silent
      const d=decode(name,bytes);if(!d)throw Error(`Unexpected reply for ${name}`);
      Object.assign(out,d);
    }
    return out;
  }
  // Keeps what the interrupted trip learned, then starts clean.
  newFeed(){this.routes?.end();this.feed=new VehicleFeed(this.routes);}
  resetFeed(){
    this.revision++;this.newFeed();this.values=null;this.at=-Infinity;
    this.recentDrive=-Infinity;this.nextPoll=this.misses=0;this.lastTest=null;this.dongle.close?.();
  }
  pause(on){
    if(this.busy)throw Error('Finish the current car check first');
    this.paused=on;this.resetFeed();this.link=on?'paused':this.paired?'connecting':'not_set_up';
    this.error=null;
  }
  async sample(){
    const rev=this.revision,at=this.clock(),feed=this.feed,address=this.paired.address;
    const key=feed.key(at,!!this.dongle.voltage);
    if(!key){this.nextPoll=at+100;return;}
    let data=null,silent=false;
    try{
      if(key==='volts'){
        const v=await this.dongle.voltage(address);
        if(Number.isFinite(v)&&v>5&&v<20)data={adapter_v:v};
      }else{
        const code=reads[key],b=await this.dongle.request(address,code.slice(0,2),code.slice(2));
        if(b===null)silent=true;else data=decode(key,b);
      }
    }catch(e){
      if(this.revision!==rev)return;
      if(!e.channelOnly){
        this.newFeed();this.link='no_dongle';this.error='Adapter connection interrupted';
        this.nextPoll=this.clock()+Math.min(30000,1000*2**Math.min(5,this.misses++));return;
      }
    }
    if(rev!==this.revision)return;
    const now=this.clock();
    feed.put(key,data,at,now);
    if(key==='gear'&&data?.gear){
      if(data.gear==='D'||data.gear==='R')this.recentDrive=now;
      else if(data.gear==='P')this.recentDrive=-Infinity;
    }
    // Lighting observations never establish or extend vehicle supervision.
    if(key==='lamps'||key==='ambient'){
      this.nextPoll=Math.max(at+100,now);
      return;
    }
    if(key!=='volts'&&data){
      this.misses=0;this.at=now;this.link='ok';this.error=null;
    }else if(silent&&++this.misses>=4){
      // A burst of NO DATA while driving does not prove the vehicle slept.
      // Discard even recent values. Recheck at a bounded rate for one minute.
      this.newFeed();
      if(now>=this.recentDrive&&now-this.recentDrive<60000){
        this.link='connecting';this.error='Vehicle readings interrupted';this.nextPoll=now+500;return;
      }
      this.link='car_asleep';
      this.nextPoll=now+Math.min(30000,1000*2**Math.min(5,this.misses-4));return;
    }
    this.nextPoll=Math.max(at+100,now);
    if(feed.value('gear',now)?.gear==='P'&&feed.parkStep>=15)this.nextPoll=now+350;
  }
  /** The monitor schedules the next read after this one settles. */
  async poll(){
    if(this.paused||!this.paired||this.polling||this.busy||this.clock()<this.nextPoll)return;
    const rev=this.revision,started=this.clock();
    this.polling=true;const before=this.link;
    try{
      if(this.focused){
        await this.sample();
        if(this.revision===rev&&this.link!==before){
          const note={ok:'Car link working',car_asleep:'Car is asleep',no_dongle:'Adapter connection interrupted'}[this.link];
          if(note)this.log(note);
        }
        return;
      }
      const v=await this.readAll();
      if(rev!==this.revision)return;
      if(v){this.values=v;this.at=started;this.link='ok';}else{this.values=null;this.link='car_asleep';}
      this.error=null;
    }catch(e){if(rev!==this.revision)return;this.values=null;this.link='no_dongle';this.error=e.message;}
    finally{this.polling=false;}
    if(this.adaptive){
      this.misses=this.link==='ok'?0:Math.min(6,this.misses+1);
      this.nextPoll=this.misses?this.clock()+Math.min(30000,1000*2**(this.misses-1)):
        started+(this.values.gear==='P'&&this.values.speed_kph===0?1000:500);
    }
    if(this.link!==before)this.log({ok:'Car link working',car_asleep:'Car is asleep',no_dongle:'Car link lost: '+this.error}[this.link]);
  }
  async run(name,work){
    if(this.busy)throw Error('Busy: '+this.busy);
    this.busy=name;this.error=null;
    try{return await work();}catch(e){this.error=e.message;throw e;}finally{this.busy=null;}
  }
  search(){return this.run('searching',async()=>{
    if(!await this.bluetooth.available())throw Error('The droid has no working Bluetooth radio');
    this.found=await this.bluetooth.scan();return this.found;});}
  pair(address){return this.run('pairing',async()=>{
    const device=this.found.find(d=>d.address===address);if(!device)throw Error('Search first, then choose a dongle from the list');
    await this.bluetooth.pair(address,device.name);
    this.resetFeed();this.paused=false;
    this.paired={address,name:device.name};this.save(this.paired);this.link='connecting';this.found=[];this.log('Car dongle paired: '+device.name);});}
  forget(){return this.run('forgetting',async()=>{
    if(this.paired){await this.bluetooth.forget(this.paired.address).catch(()=>{});this.log('Car dongle forgotten');}
    this.resetFeed();this.paused=false;this.paired=null;this.save(null);this.link='not_set_up';this.values=null;this.lastTest=null;});}
  /** A step-by-step check the tablet can show. Stops at the first step that fails. */
  test(){return this.run('testing',async()=>{
    if(this.paused)throw Error('Resume the car link first');
    const steps=[],add=(name,ok,detail)=>{steps.push({name,ok,detail});return ok;};
    const done=()=>{this.lastTest={wall_ms:Date.now(),ok:steps.every(s=>s.ok),steps};return this.lastTest;};
    if(!add('Droid Bluetooth radio',await this.bluetooth.available().catch(()=>false),'')) return done();
    if(!add('Dongle paired',Boolean(this.paired),this.paired?.name??'Search and pair first'))return done();
    let v;try{v=await this.readAll();}catch(e){add('Dongle answers',false,e.message);return done();}
    add('Dongle answers',true,this.paired.name);
    if(!add('Car answers',v!==null,v?'':'No reply. The car may be asleep: switch it on and test again'))return done();
    add('Gear',v.gear!==null,v.gear===null?`Unknown value ${v.gear_raw}`:`${v.gear} (raw ${v.gear_raw})`);
    add('Speed',true,`${v.speed_kph.toFixed(1)} km/h`);
    add('Driver door',true,`${v.driver_door_open?'open':'closed'} (raw ${v.doors_raw[0]})`);
    add('Locked',v.locked!==null,v.locked===null?'Unknown':`${v.locked?'yes':'no'} (raw ${v.doors_raw[7]})`);
    return done();});}
  snapshot(){
    const now=this.clock(),fresh=this.link==='ok'&&now>=this.at&&now-this.at<3000;
    const v=fresh?(this.focused?this.feed.snapshot(now):this.values):null;
    return {...(this.focused&&v?v:{}),paused:this.paused,...(this.dongle.simulated?{simulated:true}:{}),fitted:Boolean(this.paired),link:this.link==='ok'&&!fresh?'connecting':this.link,busy:this.busy,error:this.error,
      dongle:this.paired,found:this.found,
      state:this.link==='car_asleep'?'asleep':carState(v),
      gear:v?.gear??null,speed_kph:v?.speed_kph??null,driver_door_open:v?.driver_door_open??null,any_door_open:v?.any_door_open??null,open:v?.open??null,locked:v?.locked??null,
      age_ms:v?(this.focused?v.age.gear??null:now-this.at):null,test:this.lastTest,values_assumed:true};
  }
}
