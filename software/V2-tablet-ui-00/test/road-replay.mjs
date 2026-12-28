// Recorded requests, simulated serial framing, real station and tablet modules,
// virtual Motion 09 rig, synthetic detector input. No live service or socket.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {recording,recorderPort} from './recorded-elm.mjs';
import {decode} from '../host/vehicle-feed.mjs';
import {CarLink} from '../host/carlink.mjs';
import {Station} from '../host/station.mjs';
import {ObservationStore} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {Driver} from '../public/driver.mjs';
import {RoadWatch,readVision,ViewTracks,watchCue} from '../public/copilot.mjs';
import {A,signed} from '../public/look-plan.mjs';

const [log,dest,binary]=process.argv.slice(2);
if(!log||!dest||!binary)throw Error('Run test/road-replay.sh with a log and output folder');
const {events,last,timed,other}=recording(fs.readFileSync(log,'utf8'));
fs.mkdirSync(dest,{recursive:true});
const rig=spawn(binary,[],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:rig.stdout})[Symbol.asyncIterator]();
const closed=new Promise(resolve=>rig.once('close',resolve));
async function step(dt,target=999){
  rig.stdin.write(dt+' '+target+'\n');
  const {value}=await lines.next();
  assert.ok(value,'Motion fixture stopped');
  const [yaw,rate,ready,steps,delta,landings]=value.split(' ').map(Number);
  return {yaw,rate,ready,steps,delta,landings};
}
// The tablet polls 250 ms after each response. 275 ms adds an
// illustrative 25 ms round trip, independent of the recorder's timing.
const period=Number(process.env.RD01_REPLAY_MS??100);
assert.ok([100,250,275].includes(period));
const rtt=period===275?25:15;
// Fault injection replaces replies only in the in-memory port. A camera
// stall stops publishing metadata while the virtual controller keeps moving.
const interval=name=>{
  const value=process.env[name];if(!value)return null;
  assert.match(value,/^\d+-\d+$/);
  const [start,end]=value.split('-').map(Number);
  assert.ok(start<end&&end<=last);
  return {start,end};
};
const outage=interval('RD01_NO_DATA'),freeze=interval('RD01_FREEZE');
const during=(i,t)=>i&&t>=i.start&&t<i.end;
let now=0,readAt=null;
const clock=()=>now,elm=recorderPort();
const link=new CarLink({clock:()=>readAt??now,dongle:elm.dongle,saved:{address:'recording'}});
const store=new ObservationStore(clock),station=new Station({clock,store,car:link,control:null});
const watch=new RoadWatch(),tracks=new ViewTracks(),driver=new Driver();
const holdGaps=process.env.RD01_HOLD_GAP==='1';
let gapStart=null;
const stats={period,rtt,outage,freeze,holdGaps,injectedLosses:0,movement:[],timed,other,reads:0,ok:0,failed:0,accepted:0,commands:0,
  approaches:[],alerts:[],maxRate:0,unexpectedHardwareCues:0};
const trace=['elapsed_ms,gear,input,target_deg,model_yaw_deg,model_deg_s,ready,synthetic_announcement'];
// The phone chose the query order. Preserve the real start and end times
// rather than inventing a reply for a different poll. Exercise the actual
// CarLink read/decode path, with its scheduler tested independently.
function recordedKey(e){
  elm.select(e);
  link.feed.key=()=>e.key;
}
async function ingest(e){
  if(e.reset){link.resetFeed();link.link='connecting';return;}
  if(e.key!=='volts'&&during(outage,e.end)){
    e={...e,result:'silent',raw:''};stats.injectedLosses++;
  }
  readAt=e.at;
  recordedKey(e);
  const p=link.sample();
  readAt=e.end;await p;readAt=null;
  if(e.key==='volts')return;
  stats.readings??={};
  stats.readings[e.key]=(stats.readings[e.key]??0)+1;
  stats.reads++;
  if(e.result==='ok')stats.ok++;else stats.failed++;
  if(e.result==='ok'&&link.feed.samples.get(e.key)?.at===e.at){
    stats.accepted++;
    if(e.key==='wheels'||e.key==='speed'){
      const d=decode(e.key,Buffer.from(e.raw,'hex'));
      if((d?.speed_kph??Math.max(...(d?.wheel_kph??[0])))>0)stats.movement.push({at:e.end,source:e.key});
    }
  }
  if(e.result!=='ok')assert.notEqual(link.feed.samples.get(e.key)?.at,e.at);
}
let n=0,seq=0,goal=0,current=null,previous=null,peak=0,lastSpeech=-Infinity,holdUntil=0;
let pose=await step(0),initial=pose.steps;
try{
  for(let t=period;t<=last+13000;t+=period){
    while(n<events.length&&events[n].end<=t)await ingest(events[n++]);
    now=t;
    pose=await step(period);
    const yaw=signed(pose.yaw),c={schema:2,state:pose.ready?'READY':'PANNING',boot:'1234abcd',sequence:++seq,uptime_ms:now,
      reference_valid:true,sensors_valid:true,hall_ready:true,hall_active:Math.abs(yaw)<4,reference_warning:false,
      yaw_deg:pose.yaw,temperature_c:25,temperature_valid:true,onchip_temperature:true,
      lamp_enabled:false,last_command_seq:stats.commands,faults:[]};
    assert.ok(store.ingestController(c));
    const snapshot=link.snapshot();
    if(watchCue(snapshot,false))stats.unexpectedHardwareCues++;
    const car={...snapshot,age_ms:Number.isFinite(snapshot.age_ms)?snapshot.age_ms+rtt:null,
      age:Object.fromEntries(Object.entries(snapshot.age??{}).map(([k,a])=>[k,a+rtt]))};
    // Match the tablet's transport allowance at the freshness boundary.
    for(const [name,key] of [['gear','gear'],['indicator','stalk'],['reverse','reverse'],['torque_nm','torque']]){
      if(!(car.age[key]<=1500))delete car[name];
    }
    // Inject an artificial person when a cue is present. This tests the
    // perception transport, confirmation and wording, not object recognition.
    const input=car.gear==='R'&&car.reverse===true?'rear':car.gear==='D'&&!car.hazards&&car.reverse!==true&&['left','right'].includes(car.indicator)?car.indicator:null;
    const detections=input?[{name:'person',confidence:.92,x:240,y:100,w:110,h:205}]:[];
    if(!during(freeze,now))store.ingestCamera(Buffer.from(JSON.stringify({schema:1,source:'fixture',sequence:seq,width:640,height:480,
      published_mono_ms:now-40,inference_valid:true,detections})));
    station.observe();
    const r=JSON.parse(JSON.stringify(station.report(true)));
    assert.equal(r.status.read_only,true);
    assert.equal(r.car.values_assumed,true);
    const items=tracks.update(readVision(r),r.vision_v1?.published_mono_ms,c.yaw_deg);
    const result=watch.update(r,items,rtt,false);
    if(during(outage,t)&&t>=outage.start+1500){
      assert.equal(input,null);assert.equal(result.speech,'');stats.cleared=true;
    }
    if(during(freeze,t)&&t>=freeze.start+500){
      assert.equal(result.speech,'');stats.videoExpired=true;
    }
    let said='';
    if(result.speech&&now-lastSpeech>5000){
      assert.ok(input&&pose.ready&&items.length);
      said=result.speech;watch.announced(said);lastSpeech=now;stats.alerts.push({at:t,said,input});
    }
    const frameAge=r.status.camera.status==='observing'&&Number.isFinite(r.camera?.frame_age_ms)?
      r.camera.frame_age_ms+rtt:null;
    const out=driver.observe(car,t,1760000000000+t,{pose:{valid:true,referenced:true,heading:yaw,
      rate:pose.rate,age:rtt/1000},frameAge,override:frameAge===null||frameAge>500});
    const proposal=out.decision;
    // No lease exists. Only the test binary can receive these targets.
    // Compare immediate return with a bounded brake and hold. Only the
    // simulated motor may hold position. The cue and speech still expire.
    if(current&&current.input!==input){
      current.end=t;current.peak=peak;current=null;
    }
    if(input&&!current){
      current={input,start:t};peak=0;stats.approaches.push(current);holdUntil=t+200;
    }
    if(current){
      peak=Math.max(peak,Math.abs(yaw));
      if(pose.ready&&Math.abs(yaw)>1&&Math.abs(signed(yaw-goal))<1&&
         (input==='rear'?Math.abs(yaw)>179:Math.abs(yaw)>=16.9&&(input==='right'?yaw>0:yaw<0)))current.settled??=t;
      if(input==='rear'&&Math.abs(yaw)>=152)current.inside??=t;
    }
    let target=goal;
    const missing=!car.gear||car.gear==='R'&&car.reverse==null||car.gear==='D'&&car.indicator==null;
    if(input||!missing)gapStart=null;
    if(!input&&previous&&missing&&holdGaps){
      // The rig keeps receiving controller feedback and a heartbeat.
      // Project stopping distance from reported rate, never from lost OBD.
      gapStart=t;
      if(!pose.ready)target=Math.round(signed(yaw+pose.rate*Math.abs(pose.rate)/(2*A)));
    }
    if(!input&&(gapStart===null||t-gapStart>=4000))target=0;
    else if(input&&t>=holdUntil&&Number.isFinite(proposal.target))target=Math.round(proposal.target);
    if(target!==goal){
      stats.commands++;await step(0,target);goal=target;
      if(current)current.request??=t;
    }
    stats.maxRate=Math.max(stats.maxRate,Math.abs(pose.rate));
    if(input||previous||goal||Math.abs(yaw)>.1||!pose.ready||t%1000===0)
      trace.push([t,car.gear??'',input??'',goal,yaw.toFixed(2),pose.rate,pose.ready,said].join(','));
    previous=input;
  }
}finally{rig.stdin.end();}
assert.equal(await closed,0);
Object.assign(stats,{yawRequests:stats.commands,...elm.stats(),steps:pose.steps-initial,peakRateChange5ms:pose.delta,terminalRoundingTicks:pose.landings,finalYaw:signed(pose.yaw),ready:!!pose.ready});
assert.equal(stats.unexpectedHardwareCues,0);
assert.equal(stats.commands,stats.reads);
stats.serialReads=stats.commands;delete stats.commands;
assert.ok(Math.abs(stats.finalYaw)<1&&stats.ready,JSON.stringify(pose));
assert.ok(pose.delta<=.1801||(pose.landings>0&&pose.delta<.1901),JSON.stringify(pose));
for(const a of stats.approaches.filter(x=>x.input==='rear')){
  for(const source of ['speed','wheels']){
    const first=stats.movement.find(x=>x.source===source&&x.at>=a.start&&x.at<a.end);
    if(first)a[source]=first.at;
  }
}
delete stats.movement;
if(outage&&outage.end-outage.start>=1500+period)assert.ok(stats.cleared&&stats.injectedLosses);
if(freeze&&freeze.end-freeze.start>=500+period)assert.ok(stats.videoExpired);
fs.writeFileSync(dest+'/trace.csv',trace.join('\n')+'\n');
fs.writeFileSync(dest+'/replay.json',JSON.stringify(stats,null,2)+'\n');
console.log(JSON.stringify(stats));
