import assert from 'node:assert/strict';
import test from 'node:test';
import {RoadWatch,ViewTracks,readVision,watchCue} from '../public/copilot.mjs';
import {WheelDisplay} from '../public/vehicle-assistant.mjs';
import {VehicleFeed,decode,reads} from '../host/vehicle-feed.mjs';
import {CarLink} from '../host/carlink.mjs';
import {recorderPort} from './recorded-elm.mjs';

const report=()=>({
  generated_mono_ms:1000,simulation:false,
  status:{controller:{boot:'12345678',age_ms:20,state:'READY',sensors_valid:true,reference_valid:true,yaw_deg:35,faults:[]},
    camera:{status:'observing',counts:{person:1}}},
  car:{link:'ok',gear:'D',age_ms:200,indicator:'right',age:{gear:200,stalk:350},values_assumed:true},
  camera:{frame_age_ms:30},vision_v1:{source:'sim',sequence:0,published_mono_ms:970,
    detections:[{name:'person',x:.4,y:.2,w:.25,h:.6,confidence:.9}]}
});
function sample(){
  const r=report(),w=new RoadWatch(),tracks=new ViewTracks();
  const tick=(advance=true,delay=20)=>{
    r.generated_mono_ms+=100;
    const f=r.vision_v1;
    if(advance){f.sequence++;f.published_mono_ms=r.generated_mono_ms-r.camera.frame_age_ms;}
    const items=tracks.update(readVision(r),f.published_mono_ms,r.status.controller.yaw_deg);
    return w.update(r,items,delay);
  };
  return {r,w,tick};
}
test('two fresh tracked observations after cue, no directional claim from a provisional vehicle',()=>{
  const {r,w,tick}=sample();
  assert.equal(watchCue(r.car,false),null);
  assert.equal(tick().speech,'');assert.equal(tick().speech,'');
  assert.equal(tick(false).speech,'');
  const result=tick();assert.equal(result.speech,'person in camera view');
  w.announced(result.speech);assert.equal(tick().speech,'');
  r.car.indicator='off';assert.equal(tick().line,'');
  r.car.values_assumed=false;r.car.indicator='right';
  tick();tick();assert.equal(tick().speech,'person in right view');
});
test('motion and a stale frame after the pan cannot confirm a detection',()=>{
  const {r,tick}=sample();r.car.values_assumed=false;
  r.status.controller.state='PANNING';
  for(let i=0;i<4;i++)assert.equal(tick().speech,'');
  r.status.controller.state='READY';assert.equal(tick(false).speech,'');
  assert.equal(tick().speech,'');assert.equal(tick().speech,'person in right view');
  r.status.controller.yaw_deg=8;
  assert.equal(tick().speech,'');assert.equal(tick().speech,'person in camera view');
});
test('assistance rejects contradictions, delayed frames, disabled channels and hazards',()=>{
  for(const mutate of [
    r=>r.car.age.stalk=1490,r=>r.car.age.gear=1490,r=>r.car.age_ms=-1,r=>r.car.hazards=true,
    r=>r.car.reverse=true,r=>r.car.gear='R',r=>r.car.link='connecting',r=>r.car.gear='N',
    r=>r.status.controller.faults=['driver'],r=>r.status.controller.age_ms=340,
    r=>r.status.camera.status='lost',r=>r.camera.frame_age_ms=490,r=>r.car.simulated=true,
    r=>r.vision_v1.detections[0].confidence=.35,r=>r.status.camera.counts={}
  ]){
    const {r,tick}=sample();tick();tick();mutate(r);
    for(let i=0;i<4;i++)assert.equal(tick().speech,'',String(mutate));
  }
});
test('feedback after a cue switch must belong to the new view',()=>{
  const {r,tick}=sample();
  tick();tick();Object.assign(r.car,{gear:'R',reverse:true,values_assumed:false});
  r.car.age.reverse=150;r.status.controller.yaw_deg=180;
  assert.equal(tick().speech,'');assert.equal(tick().speech,'');
  assert.equal(tick().speech,'person in rear view');
  r.car.reverse=false;assert.equal(tick().line,'');assert.equal(watchCue(r.car,false),null);
});
test('visual wheel coasts briefly, never writes back or crosses a gear change',()=>{
  const dial=new WheelDisplay(),v={age:{gear:100,angle:450}},s={link:'ok',gear:'D',rate:4,angle:14};
  dial.record(v,s,100);assert.equal(dial.read(150),null);
  const missing={...s,angle:null,rate:null};
  dial.record(v,missing,500);assert.equal(dial.read(750),15);
  assert.equal(missing.angle,null);assert.equal(dial.read(901),null);
  dial.record(v,s,1500);dial.record(v,{...missing,gear:'R'},1700);
  assert.equal(dial.read(1750),null);
  dial.record(v,{...s,rate:60},2000);dial.record(v,missing,2150);assert.equal(dial.read(2200),null);
  dial.record(v,s,3000);dial.record(v,{...missing,link:'connecting'},3200);
  assert.equal(dial.read(3300),null);
});
test('zero-based DSC slots, invalid temperature and undefined confirmation stay separate',()=>{
  for(let i=0;i<=4;i++){
    const raw=Buffer.from('0000000000e308120000','hex');raw[4]=i;
    const d=decode('tire1',raw);
    if(i===4)assert.equal(d,null);else assert.equal(d.tire1.position,i);
    raw[7]=127;assert.equal(decode('tire1',raw),null);
  }
  const f=new VehicleFeed();
  f.put('positions',decode('positions',Buffer.from('0101ff','hex')),500,550);
  f.put('tire1',{tire1:{position:0,bar:2.25}},600,700);
  assert.equal(f.snapshot(800).tire1,undefined);
});
test('late, out of order and failed data never sustain a cue',()=>{
  const f=new VehicleFeed();
  f.put('gear',{gear:'D'},1000,1100);f.put('gear',{gear:'R'},800,1200);
  f.put('stalk',{indicator:'left'},1000,2550);
  assert.equal(f.value('gear',1500).gear,'D');assert.equal(f.value('stalk',2550),null);
  f.put('angle',{steering_deg:2},1600,1700);f.put('gear',null,1800,1900);
  assert.equal(f.value('angle',2000),null);
});
test('production polling over ELM loses a driving feed, retries and reacquires direction from scratch',async()=>{
  let t=0,phase='drive',selected;
  const port=recorderPort(),sent=[];
  const link=new CarLink({clock:()=>t,saved:{address:'fixture'},dongle:{vehicleFeed:true,
    async request(to,mod,id){
      const key=Object.keys(reads).find(k=>reads[k]===mod+id);
      const raw=({gear:phase==='rear'?'07':'05',reverse:'0001',stalk:'000000010002',speed:'0172',
        angle:'00000064000303',torque:'010000',soc:'02EE00000000'})[key];
      const result=phase==='silent'||!raw?'silent':'ok';
      sent.push(key);port.select({mod,id,raw,key,result});
      t+=265;
      return port.dongle.request(to,mod,id);
    }
  }});
  const pump=async n=>{
    for(let i=0;i<n;i++){
      t=Math.max(t+10,link.nextPoll);await link.poll();selected=link.snapshot();
      assert.equal(watchCue(selected,false),null);
    }
  };
  await pump(12);assert.equal(selected.gear,'D');assert.ok(sent.includes('angle'));
  phase='silent';await pump(9);
  assert.equal(selected.link,'connecting');assert.equal(selected.gear,null);
  assert.equal(selected.indicator,undefined);assert.ok(link.nextPoll-t<=500);
  phase='rear';await pump(2);
  assert.equal(selected.gear,'R');assert.equal(selected.reverse,true);
  assert.equal(selected.indicator,undefined);assert.equal(selected.values_assumed,true);
  assert.equal(port.stats().connections,1);
});
