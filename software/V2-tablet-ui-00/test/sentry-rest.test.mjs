import test from 'node:test';
import assert from 'node:assert/strict';
import {Station} from '../host/station.mjs';
import {Companion} from '../host/companion.mjs';
import {cameraSwitch,REST_AFTER} from '../host/sentry-rest.mjs';
import {companionPort} from '../host/companion-port.mjs';

function rig({sensor=true,car={link:'car_asleep',fitted:true,state:'asleep'}}={}){
  let t=10000,on=true,shownAt=0;
  const c={boot:'00000011',state:'READY',temperature_valid:true,onchip_temperature:true,temperature_c:20,age_ms:10,
    faults:[],reference_valid:true,yaw_deg:0,hall_ready:true,sensors_valid:true};
  const motor={boot:c.boot,ok:true},bump={boot:c.boot,watching:true,settling:false,events:0},calls=[],power=[];
  const store={snapshot:()=>({controller:c,camera:{status:on&&t>=shownAt?'observing':'unavailable',counts:{}}}),
    camera:{source:'cam',sequence:1,published_mono_ms:t,inference_valid:true,detections:[]}};
  const station=new Station({store,clock:()=>t,control:null,car:car?{snapshot:()=>car}:null});
  // The real camera took 5 to 7 seconds to return on 27 December 2026.
  station.cameraPower=want=>{power.push(want);if(want&&!on)shownAt=t+7000;on=want;};
  const control={snapshot:()=>({actions:{yaw:true},can_acquire:!control.lease,operation:control.op}),
    acquire:()=>{control.lease={id:'own'};calls.push('enable');return {lease:'own'};},renew:()=>{},revoke:()=>{control.lease=null;},
    command:r=>{calls.push(r.action==='STOP'?'stop':r.argument_mdeg/1000);if(r.action==='STOP')control.lease=null;else c.yaw_deg=r.argument_mdeg/1000;
      control.op={request_id:r.request_id,status:'completed'};}};
  const b=station.companion=new Companion(station,{port:{control,driver:()=>motor,qualified:()=>true,bump:()=>sensor?bump:null}});
  const tick=(dt=200)=>{t+=dt;if(on&&t>=shownAt)Object.assign(store.camera,{sequence:store.camera.sequence+1,published_mono_ms:t});b.tick();};
  const run=ms=>{for(let i=0;i<ms;i+=200)tick();};
  b.request({action:'mode',mode:'sentry'});run(400);
  return {b,station,c,car,motor,bump,calls,power,run,tick};
}
test('a quiet Sentry rests the camera; a knock wakes it and gives one look around',()=>{
  const r=rig();r.b.request({action:'motion',enabled:true});
  r.run(REST_AFTER-2000);assert.deepEqual(r.power,[]);
  r.run(3000);assert.deepEqual(r.power,[false]);assert.equal(r.b.snapshot().state,'resting');
  assert.match(r.b.snapshot().issue,/Low power watch/);assert.deepEqual(r.calls,[]);
  r.bump.events++;r.tick();assert.deepEqual(r.power,[false,true]);
  r.run(6000);assert.deepEqual(r.calls,[]);                       // no turn before there is a picture
  r.run(20000);assert.deepEqual(r.calls,['enable',90,180,270,0,'stop']);assert.equal(r.b.session,null);
  r.run(200000);assert.equal(r.power.at(-1),false);               // rests again, sooner
});
test('without a working knock sensor the camera never rests',()=>{
  const none=rig({sensor:false});none.run(REST_AFTER+60000);assert.deepEqual(none.power,[]);
  const r=rig();r.run(REST_AFTER+1000);assert.deepEqual(r.power,[false]);
  r.bump.watching=false;r.run(400);assert.deepEqual(r.power,[false,true]);
  r.run(REST_AFTER*2);assert.equal(r.power.length,2);
});
test('the head stays still unless motion is on, the droid is healthy and the car is not moving',()=>{
  const knock=(change,on=true)=>{const r=rig();if(on)r.b.request({action:'motion',enabled:true});change(r);r.run(REST_AFTER+1000);r.bump.events++;r.run(30000);return r;};
  assert.deepEqual(knock(()=>{},false).calls,[]);
  const off=knock(r=>r.b.request({action:'motion',enabled:false}));assert.deepEqual(off.calls,[]);assert.equal(off.power.at(-1),true);
  assert.deepEqual(knock(r=>{r.motor.recovery={phase:'restored',count:1};}).calls,[]);
  const bad=knock(r=>{r.c.state='HARD_FAULT';r.c.faults=['driver'];r.motor.ok=false;});
  assert.deepEqual(bad.calls,[]);assert.deepEqual(bad.power.slice(0,2),[false,true]);   // still wakes the camera
  const reboot=knock(r=>{r.c.boot=r.motor.boot='00000012';});assert.deepEqual(reboot.calls,[]);
});
test('Motion Off, a tablet stop and leaving Sentry each end the look; driving brings the camera back',()=>{
  const looking=()=>{const r=rig();r.b.request({action:'motion',enabled:true});r.run(REST_AFTER+1000);r.bump.events++;r.run(8000);assert.ok(r.b.session?.own);return r;};
  let r=looking();r.b.request({action:'motion',enabled:false});assert.equal(r.calls.at(-1),'stop');
  r=looking();r.b.request({action:'stop'});r.run(5000);assert.equal(r.calls.at(-1),'stop');
  r=looking();Object.assign(r.car,{link:'ok',state:'under_way',gear:'D',speed_kph:20,age_ms:10});r.run(400);assert.equal(r.calls.at(-1),'stop');assert.notEqual(r.b.mode,'sentry');
  r=rig({car:null});r.run(REST_AFTER+1000);assert.equal(r.power.at(-1),false);r.b.request({action:'mode',mode:'parked'});r.run(400);assert.equal(r.power.at(-1),true);
  r=rig();r.run(REST_AFTER+1000);r.b.request({action:'wake'});assert.equal(r.power.at(-1),true);
});
test('repeated knocks give one look a minute, and a controller restart is not a knock',()=>{
  const r=rig();r.b.request({action:'motion',enabled:true});
  for(let i=0;i<20;i++){r.bump.events++;r.run(2000);}
  assert.equal(r.calls.filter(x=>x==='enable').length,1);
  const q=rig();q.run(REST_AFTER+1000);q.bump.boot='00000012';q.bump.events=9;q.run(400);assert.deepEqual(q.power,[false]);
});
test('the camera switch runs one request at a time, retries, and ends on the newest wish',async()=>{
  const asked=[];let finish;
  const set=cameraSwitch((on,done)=>{asked.push(on);finish=done;},5);
  set(false);set(true);set(false);assert.deepEqual(asked,[false]);
  set(true);finish(null);assert.deepEqual(asked,[false,true]);
  finish(Error('busy'));await new Promise(r=>setTimeout(r,20));assert.deepEqual(asked,[false,true,true]);
  finish(null);set(true);assert.equal(asked.length,3);
});
test('an older controller is asked about its sensor once a minute, never repeatedly',async()=>{
  let t=1000;const sent=[];
  const c={boot:'0a1b2c3d',state:'UNHOMED',faults:[],age_ms:10,uptime_ms:5000,reference_valid:false};
  const store={snapshot:()=>({controller:c}),ingestController:()=>true};
  const port=companionPort({store,clock:()=>t,position:null},async line=>{sent.push(String(line));});
  assert.equal(port.bump(),null);
  for(let i=0;i<200;i++){t+=50;port.tick();}
  assert.ok(sent.filter(l=>l.includes('|READ|17|')).length<=1);
});
