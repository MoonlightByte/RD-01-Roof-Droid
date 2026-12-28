import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {RoadWatch,PersonAlert,watchCue} from '../public/copilot.mjs';
import {path} from '../public/look-plan.mjs';

// Boxes that the public SSD and YOLO11n models returned for simulated pictures. See V2-crosswalk-view-00.
const boxes=JSON.parse(readFileSync(new URL('./crosswalk-boxes.json',import.meta.url)));
const person=(x=.4,confidence=.45,y=.5)=>({name:'person',x,y,w:.04,h:.12,confidence});
function rig(indicator='left',{verified=true}={}){
  const road=new RoadWatch(),alert=new PersonAlert();let now=1000,seq=0;
  const r={generated_mono_ms:now,simulation:false,camera:{frame_age_ms:30},
    status:{controller:{boot:'12345678',age_ms:20,state:'READY',sensors_valid:true,reference_valid:true,yaw_deg:indicator==='left'?320:35,faults:[]},camera:{status:'observing',counts:{}}},
    car:{link:'ok',gear:'D',age_ms:200,indicator,age:{gear:200,stalk:200},values_assumed:!verified},vision_v1:{source:'sim',sequence:0,published_mono_ms:970,detections:[]}};
  const see=(...detections)=>{now+=250;r.generated_mono_ms=now;Object.assign(r.vision_v1,{sequence:++seq,published_mono_ms:now-30,detections});
    road.update(r,[],20);const out=alert.update(r,road.view);if(out.speech)alert.announced(out.side);return out;};
  return {r,see,now:()=>now};
}
test('two weak sightings of one person name the side once',()=>{
  const {see}=rig();
  see();assert.equal(see(person()).text,'');
  const hit=see(person(.42));assert.deepEqual(hit,{text:'Person on the left',side:'left',speech:'Person on the left'});
  assert.deepEqual(see(person(.46)),{text:'Person on the left',side:'left',speech:''});
  assert.equal(see().text,'Person on the left');                       // one missed picture does not blink
  for(let i=0;i<5;i++)see();
  assert.equal(see().text,'');for(let i=0;i<9;i++)see();
  see(person());assert.equal(see(person()).speech,'Person on the left');   // someone new, later
});
test('scattered, weak or other objects never alert',()=>{
  const {see}=rig();see();
  for(let i=0;i<12;i++)assert.equal(see(person([.02,.18,.34,.5,.66,.82][i%6])).text,'');
  for(let i=0;i<6;i++)assert.equal(see(person(.4,.24),{...person(.4,.9),name:'fire hydrant'}).text,'');
});
test('right turn, straight ahead, several people and an unknown heading',()=>{
  let q=rig('right');q.see();q.see(person(.5));assert.equal(q.see(person(.5)).text,'Person on the right');
  q=rig();q.see();q.see(person(.95));assert.equal(q.see(person(.95)).text,'Person ahead');
  q=rig();q.see();q.see(person(.3),person(.6),person(.95));assert.equal(q.see(person(.3),person(.6),person(.95)).text,'People on the left');
  q=rig('left',{verified:false});assert.equal(watchCue(q.r.car,false),null);
  q.r.status.controller.reference_valid=false;q.see();q.see(person());assert.equal(q.see(person()).text,'Person in camera view');
  q=rig();q.see();q.see({...person(),name:'bicycle'});assert.equal(q.see({...person(),name:'bicycle'}).text,'Bicycle on the left');
  assert.equal((q.see({...person(),name:'bicycle'},person(.41)),q.see({...person(),name:'bicycle'},person(.41))).text,'Person on the left');
});
test('no alert without a signal, while the head turns, with stale data, or for a repeated picture',()=>{
  for(const mutate of [r=>r.car.indicator='off',r=>r.car.hazards=true,r=>r.car.age.stalk=1600,r=>r.status.controller.state='PANNING',
      r=>r.camera.frame_age_ms=700,r=>r.status.camera.status='lost',r=>r.car.link='connecting']){
    const {r,see}=rig();see();see(person());mutate(r);
    for(let i=0;i<4;i++)assert.equal(see(person()).text,'',String(mutate));
  }
  const q=rig(),road=new RoadWatch(),alert=new PersonAlert();q.see(person());
  for(let i=0;i<6;i++){road.update(q.r,[],0);assert.equal(alert.update(q.r,road.view).text,'');}
});
test('simulated left turn at a stop: signal, 40 degree look, alert',t=>{
  const turn=path(40).seconds,result={};
  for(const model of ['ssd left40_z1','yolo left40_z1','ssd left40_z2'])for(const cut of [.6,.4,.3]){
    const {r,see,now}=rig(),t0=now();let first=null,i=0;
    assert.equal(watchCue(r.car,false).angle,320);
    while(now()-t0<9000&&first===null){
      const moving=(now()-t0)/1000<turn;r.status.controller.state=moving?'PANNING':'READY';
      const list=moving?[]:boxes[model][i++%24].filter(b=>b[0]>=cut).map(([confidence,x,y,w,h])=>({name:'person',confidence,x,y,w,h}));
      if(see(...list).speech)first=(now()-t0)/1000;
    }
    result[model+' at '+cut]=first;
  }
  t.diagnostic('seconds from signal to alert: '+JSON.stringify(result));
  assert.ok(result['yolo left40_z1 at 0.4']<4.5&&result['ssd left40_z2 at 0.4']<4.5);
  assert.equal(result['ssd left40_z1 at 0.6'],null);
});
test('one report costs well under a millisecond',t=>{
  const {see}=rig();const many=Array.from({length:20},(_,i)=>person(i/21,.8));see();
  const a=performance.now();for(let i=0;i<4000;i++)see(...many);const each=(performance.now()-a)/4000;
  t.diagnostic('20 people, '+(each*1000).toFixed(1)+' microseconds per report on this PC');assert.ok(each<1);
});
