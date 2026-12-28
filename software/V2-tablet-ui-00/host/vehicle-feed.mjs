// Read-only BMW i3 profile. The fields used here are documented in VEHICLE-029.md.
// Local clocks are monotonic milliseconds. A timestamp precedes the transport call.
export const reads={
  gear:'1ADEDD',reverse:'40D540',stalk:'40D582',speed:'60D107',doors:'56DCDD',
  angle:'30DB57',torque:'30DB99',wheels:'29DBE4',pressure:'29DBE5',soc:'07DDBC',
  air:'78D96B',supply:'1ADDF6',range:'60D111',cells:'07DDBF',pack:'07DDC0',
  lamps:'40D542',ambient:'40D3BE',
  rain:'40D376',charger:'14DEF6',pads:'29DBDF',positions:'29DC95',
  tire1:'29DC98',tire2:'29DC99',tire3:'29DC9A',tire4:'29DC9B'
};
export const GEARS={5:'D',6:'N',7:'R',8:'P'};
export const DOORS=['driver door','passenger door','rear driver door','rear passenger door','bonnet','boot'];
const between=(n,l,h)=>Number.isFinite(n)&&n>=l&&n<=h;
export function decode(name,b){
  if(!(b instanceof Uint8Array)||!b.length)return null;
  const n=b.length,u=i=>b[i]*256+b[i+1],s=i=>(u(i)<<16)>>16;
  switch(name){
    // BMW BDC RES_0XD542_D distinguishes actual lamp functions from
    // the switch position, the indicator stalk and the daytime lights.
    case 'lamps':
      if(n!==20||b[0]!==0||b.some(v=>v>1))return null;
      return {low_beam:b[3]===1,daytime_lights:b[4]===1,high_beam:b[5]===1,
        headlights_on:b[3]===1||b[5]===1,hazards:b[18]===1||b[6]===1&&b[7]===1,
        flashing:b[18]===1||b[6]===b[7]?null:b[6]===1?'left':'right'};
    case 'ambient':
      // RES_0XD3BE_D gives instantaneous and averaged light in 100 lx.
      if(n!==14||u(0)>254||u(2)>254||u(4)>255||u(6)>255||u(8)>255)return null;
      return {ambient_lux:u(6)*100};
    case 'gear':return n===1?{gear:GEARS[b[0]]??null,gear_raw:b[0]}:null;
    case 'reverse':return n===2&&u(0)<=1?{reverse:u(0)===1}:null;
    case 'stalk':{
      const code=b[5];
      if(n!==6||code>4||b[[4,2,3,0,1][code]]!==1||b.slice(0,5).reduce((a,v)=>a+v)!==1)return null;
      return {indicator:['off','right','right','left','left'][code],tap:code===1||code===3};
    }
    case 'speed':return n===2&&u(0)<=3000?{speed_kph:u(0)/10}:null;
    case 'doors':{
      if(n<8||b.subarray(0,6).some(v=>v>1))return null;
      const open=DOORS.filter((_,i)=>b[i]===1);
      return {driver_door_open:b[0]===1,open,any_door_open:!!open.length,
        locked:b[7]>7||b[7]===0?null:!(b[7]&1),doors_raw:[...b.slice(0,8)]};
    }
    case 'angle':{
      const angle=(u(0)<<16|u(2))/100;
      return n===7&&b[6]===3&&Math.abs(angle)<=900&&Math.abs(s(4))<=1800?
        {steering_deg:angle,steering_rate:s(4)}:null;
    }
    case 'torque':return n===3&&b[2]===0&&Math.abs(s(0))<=128*40?{torque_nm:s(0)/128}:null;
    case 'wheels':{
      const a=[0,2,4,6].map(i=>Math.abs(s(i)/100));
      return n===19&&b.slice(15).every(v=>v>50&&v<=100)&&a.every(v=>v<=250)?{wheel_kph:a}:null;
    }
    case 'pressure':return n===12&&between(s(0),-20,3000)?{circuit_bar:s(0)/10}:null;
    case 'soc':return n===6&&u(0)<=1000?{soc_pct:u(0)/10}:null;
    case 'supply':return n===4&&between(u(0),700,1800)&&Math.abs(s(2))<=3000?{converter_v:u(0)/100,converter_a:s(2)/10}:null;
    case 'range':return n===12&&u(0)<=15000?{range_km:u(0)/10}:null;
    case 'air':return n===2&&between(s(0)/2-40,-40,70)?{air_c:s(0)/2-40}:null;
    case 'cells':return n===4&&between(u(0),1500,5000)&&between(u(2),u(0),5000)?{cell_spread_mv:u(2)-u(0)}:null;
    case 'pack':return n===6&&between(s(4),-5000,10000)&&s(0)<=s(4)&&s(4)<=s(2)?{battery_c:s(4)/100}:null;
    case 'rain':return n===6&&between(s(0),0,200)?{rain_pct:s(0)/2}:null;
    case 'charger':return n===7&&b[0]<=1&&b[3]<=1?{pilot_active:!!b[0],pilot_ready:!!b[3]}:null;
    case 'pads':return n===2&&b.every(x=>x<=1)?{pad_contacts:[...b]}:null;
    case 'positions':return n>=3?{positions:b[0]===1&&b[1]===1&&b[2]===1}:null;
    case 'tire1':case 'tire2':case 'tire3':case 'tire4':{
      if(n<10)return null;
      const bar=(b[5]+256*b[6])/1000,c=(b[7]<<24)>>24;
      // BMW DSC TAB_RDC_RAD_POSITION_NR is zero-based. A valid code alone
      // cannot establish identity, confirmation or a cold baseline.
      return between(bar,.05,6.29)&&between(c,-50,110)&&between(b[4],0,3)?
        {[name]:{position:b[4],bar,c}}:null;
    }
    default:return null;
  }
}
const road=['speed','torque','speed','pressure','speed','torque','speed','wheels'];
// Below 30 km/h a turn can start with no signal: read steering effort and angle more often.
const creep=['torque','speed','torque','speed','wheels','torque','speed','torque','speed','pressure'];
const reverse=['wheels','speed','angle','wheels','torque','speed'];
const parked=['positions','tire1','tire2','tire3','tire4','doors','supply','soc','range','pack','cells','charger','pads','air','rain'];
const background=['soc','doors','supply','air','range'];
export const ages={lamps:12000,ambient:16000,gear:1500,reverse:1500,stalk:1500,angle:1800,torque:1800,speed:6000,pressure:3000,wheels:4000,
  doors:20000,soc:45000,supply:45000,air:90000,range:90000,volts:45000};
// The lever springs back in about a second, and a bump may flash only a few
// times. Keep the request after the last lever or lamp evidence, and while the
// car waits at a light. The 60 second limit covers a missed cancellation.
// The owner prefers a wasted partial head turn to a late one, so steering, steering
// effort and the remembered route may also start a look. See V2-crosswalk-view-00.
// In the two recorded drives no turn was signalled above 48 km/h and no lane
// change below 72. Steering to the left reads positive.
const TURN_HOLD=10000,TURN_WAIT=60000,FAST=55,SLOW=45,CREEP=30,STEER=30,EFFORT=1.5;
export class VehicleFeed{
  constructor(routes=null){
    this.routes=routes;this.swing=null;
    this.samples=new Map();this.retry=new Map();this.n=0;this.extra=0;this.slow=0;
    this.lampsDue=0;this.ambientDue=0;this.turn=null;
    this.parkSince=null;this.parkStep=0;this.due=0;this.nextVolts=0;this.want=[];this.ok=0;this.missed=0;
  }
  value(k,now){
    const s=this.samples.get(k);
    return s&&now>=s.at&&now-s.at<=(ages[k]??90000)?s.data:null;
  }
  signal(side,at,source){
    const driver=source==='lever'||source==='lamp';
    if(this.turn?.side!==side||at-this.turn.last>TURN_HOLD){
      // A guess never replaces what the driver signalled.
      if(!driver&&this.turning(at)&&this.turn.driver)return;
      this.turn={side,since:at,last:at,source,driver,fast:this.value('speed',at)?.speed_kph>=FAST,crossed:false};
    }else{
      this.turn.last=Math.max(this.turn.last,at);
      if(driver&&!this.turn.driver)Object.assign(this.turn,{driver,source});
    }
  }
  // Starts a look the driver has not signalled: slow, in Drive, hazards off.
  guess(side,at,source,limit=CREEP){
    const v=this.value('speed',at)?.speed_kph;
    if(this.value('gear',at)?.gear!=='D'||!(v<limit)||this.value('lamps',at)?.hazards)return;
    this.signal(side,at,source);
  }
  turning(now){
    return this.turn&&now-this.turn.last<=TURN_HOLD?this.turn.side:null;
  }
  key(now,volts){
    const g=this.value('gear',now)?.gear;
    const stopped=g==='P'&&this.value('speed',now)?.speed_kph===0;
    if(!stopped)this.parkSince=null;
    if(stopped&&this.parkSince===null)this.parkSince=now;
    const validPark=stopped&&now-this.parkSince>=2400;
    for(let i=0;i<36;i++){
      const slot=this.n++%3;
      let k;
      if(!slot)k='gear';
      else if(slot===1)k=g==='D'?'stalk':g==='P'?'speed':'reverse';
      // Park provides spare slots for both light sensors. During a drive,
      // alternate headlights with existing background reads. Keep the gear,
      // direction and steering pairs on their original schedule.
      else if(validPark&&now>=this.lampsDue){k='lamps';this.lampsDue=now+3000;}
      else if(validPark&&now>=this.ambientDue){k='ambient';this.ambientDue=now+9000;}
      else if(validPark&&this.parkStep<parked.length){
        k=parked[this.parkStep++];
        if(k==='positions')for(const x of parked.slice(0,5))this.samples.delete(x);
      }else if(g==='D'&&this.want[0]==='angle')k=this.want.shift();   // keep effort and angle paired
      else if(g==='D'&&this.turning(now)&&!(now-this.samples.get('speed')?.at<2500)&&!((this.retry.get('speed')?.due??0)>now))k='speed';   // the look depends on a fresh speed
      else if(g==='D'&&this.turning(now)&&now>=this.lampsDue){k='lamps';this.lampsDue=now+1500;}
      else if(g==='D'&&this.want.length)k=this.want.shift();
      else if(this.ok>=5&&volts&&now>=this.nextVolts){k='volts';this.nextVolts=now+15000;}
      else if(this.ok>=5&&now>=this.due){
        if(['D','R','N'].includes(g)&&now>=this.lampsDue){
          k='lamps';this.lampsDue=now+8000;
        }else k=background[this.slow++%background.length];
        this.due=now+4000;
      }
      else if(g==='D'){
        const list=this.value('speed',now)?.speed_kph<CREEP?creep:road;
        k=list[this.extra++%list.length];
        if(k==='torque')this.want=['angle'];
      }
      else if(g==='R')k=reverse[this.extra++%reverse.length];
      else k='speed';
      if((this.retry.get(k)?.due??0)>now)continue;
      if(parked.slice(1,5).includes(k)&&!this.value('positions',now)?.positions)continue;
      return k;
    }
    return null;
  }
  put(k,d,at,end){
    if(!Number.isFinite(at)||!Number.isFinite(end)||at<0||at<(this.samples.get(k)?.at??0))return;
    if(!d||end<at||end-at>(ages[k]??90000)){
      this.missed++;this.samples.delete(k);
      if(k==='gear'||k==='speed'&&this.value('gear',end)?.gear==='P'){
        this.parkSince=null;
        this.samples.delete('lamps');this.samples.delete('ambient');
      }
      if(k==='gear'){
        this.want=[];
        for(const field of ['stalk','reverse','speed','angle','torque','wheels','pressure'])this.samples.delete(field);
      }
      const fails=Math.min(5,(this.retry.get(k)?.fails??0)+1);
      this.retry.set(k,{fails,due:end+Math.min(8000,250*2**fails)});return;
    }
    const changed=k==='gear'&&d.gear!==this.samples.get(k)?.data.gear;
    if(changed){
      if(d.gear==='P')this.routes?.end();
      else if(this.samples.get('gear')?.data.gear==='P')this.routes?.start();
      this.swing=null;
      this.want=[];this.turn=null;
      for(const field of ['stalk','reverse','torque','angle','speed','pressure','wheels'])this.samples.delete(field);
      this.extra=0;
    }
    if(changed||(k==='speed'&&d.speed_kph!==0&&this.value('gear',end)?.gear==='P')){
      this.samples.delete('lamps');this.samples.delete('ambient');
      this.lampsDue=this.ambientDue=0;
    }
    if(k==='gear'&&d.gear!=='P'){
      this.parkSince=null;this.parkStep=0;
      if(d.gear!=='D')this.want=[];
    }
    if(k==='speed'&&d.speed_kph!==0){this.parkSince=null;this.parkStep=0;}
    if(k==='stalk'&&d.indicator!=='off'&&this.samples.get(k)?.data.indicator!==d.indicator)
      this.want=['angle','torque','angle','speed'];
    if(k==='stalk'&&d.indicator!=='off'){
      if(this.turning(at)!==d.indicator)this.lampsDue=0;
      this.signal(d.indicator,at,'lever');
    }
    if(k==='lamps'){
      if(d.hazards)this.turn=null;
      else if(d.flashing&&this.value('gear',end)?.gear==='D')this.signal(d.flashing,at,'lamp');
    }
    if(k==='speed'){
      this.samples.set(k,{data:d,at,ms:end-at});
      this.routes?.speed(d.speed_kph,at);
      const expected=this.routes?.next();
      if(expected&&!this.turning(at))this.guess(expected,at,'route',FAST);   // slowing for the corner, not yet slow
      if(this.turning(at)){
        if(d.speed_kph===0&&at-this.turn.since<TURN_WAIT)this.turn.last=at;
        // Beside the car on a lane change, toward the crosswalk on a turn.
        if(d.speed_kph>=FAST)this.turn.fast=true;else if(d.speed_kph<SLOW)this.turn.fast=false;
      }
    }
    if(k==='angle'){
      const size=Math.abs(d.steering_deg),side=d.steering_deg>0?'left':'right';
      const slow=this.value('speed',at)?.speed_kph<40&&this.value('gear',at)?.gear==='D';
      if(size<10){
        this.swing=null;
        if(this.turn?.crossed)this.turn=null;               // the turn is finished
      }else{
        if(size>=60&&slow&&this.swing!==side){this.swing=side;this.routes?.turned(side);}
        if(size>=45&&this.turning(at)===side)this.turn.crossed=true;
        if(size>=STEER)this.guess(side,at,'steering');
      }
    }
    if(k==='torque'&&Math.abs(d.torque_nm)>=EFFORT&&!this.turning(at))this.guess(d.torque_nm>0?'left':'right',at,'effort');
    this.ok++;this.retry.delete(k);this.samples.set(k,{data:d,at,ms:end-at});
  }
  snapshot(now){
    const v={age:{},sample_ms:{},reads:this.ok,missed:this.missed};
    for(const [k,s] of this.samples){
      const d=this.value(k,now);
      if(!d)continue;
      Object.assign(v,d);v.age[k]=now-s.at;v.sample_ms[k]=s.at;
    }
    if(!v.positions)for(const k of parked.slice(1,5))delete v[k];
    delete v.doors_raw;delete v.flashing;
    const turn=this.turning(now);
    if(turn)Object.assign(v,{turn,turn_fast:this.turn.fast,turn_source:this.turn.source});
    return v;
  }
}
