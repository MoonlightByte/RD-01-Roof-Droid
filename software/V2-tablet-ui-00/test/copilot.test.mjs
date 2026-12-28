import test from 'node:test';
import assert from 'node:assert/strict';
import {Station,makeStationServer} from '../host/station.mjs';
import {readVision,describeScene,ViewTracks,watchCue,describeWatch,journal} from '../public/copilot.mjs';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';

const person={name:'person',confidence:.88,x:.4,y:.2,w:.2,h:.5};
const head={reference_valid:true,sensors_valid:true,faults:[],yaw_deg:90};
const store={camera:{published_mono_ms:1000,sequence:7,inference_valid:true,detections:[
  person,{...person,name:'bicycle'}, {...person,name:'car',confidence:.3}, {...person,name:'truck'}]},
  snapshot:()=>({schema:2,camera:{status:'observing',counts:{person:1,bicycle:1}},controller:head})};
const station=new Station({store,clock:()=>1100});

test('the installed cockpit computes the same observations as the old Pi API',async t=>{
  const token=randomBytes(24).toString('hex');
  const server=makeStationServer({store,station,token});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  const headers={Authorization:'Bearer '+token};
  const old=await (await fetch(url+'/api/station',{headers})).json();
  assert.equal(old.vision_v1,undefined);
  const fresh=await (await fetch(url+'/api/station',{headers:{...headers,'X-RD01-Vision':'boxes-v1'}})).json();
  assert.equal(fresh.observations,undefined);
  assert.equal(fresh.vision_v1.sequence,7);
  assert.deepEqual(readVision(fresh),readVision(old));
  assert.deepEqual(readVision(fresh).map(o=>[o.name,o.bearing_deg]),[['possible cyclist',90]]);
  fresh.status.controller.faults=['driver'];
  assert.equal(readVision(fresh)[0].bearing_deg,null);
  fresh.generated_mono_ms=3000;
  assert.deepEqual(readVision(fresh),[]);
  fresh.vision_v1.detections=[{...person,x:1}];
  assert.throws(()=>readVision(fresh),/Invalid detection/);
  assert.equal((await fetch(url+'/copilot.mjs')).status,200);
});

test('track numbers use distinct frames, never match two boxes and expire on loss or a pan',()=>{
  const t=new ViewTracks(),box=x=>({name:'person',box:{...person,x}});
  const update=(x,ms,yaw=359)=>t.update(x.map(box),ms,yaw);
  const id=update([.1,.6],100)[0].id;
  assert.equal(update([.1,.6],100)[0].hits,1);
  const [b,a,c]=update([.59,.11,.13],340,1);
  assert.equal(a.id,id);assert.equal(a.hits,2);
  assert.equal(new Set([a.id,b.id,c.id]).size,3);
  assert.notEqual(update([.11],500,30)[0].id,id);
  assert.equal(update([.11],1500,30)[0].hits,1);
  t.clear();assert.equal(update([.11],1600,30)[0].hits,1);
});

test('reverse takes priority, provisional, stale or ambiguous turns cannot command a look',()=>{
  const v={gear:'D',indicator:'left',age_ms:150,speed_kph:8,link:'ok',values_assumed:true,simulated:true};
  assert.equal(watchCue(v,true).angle,320);
  assert.equal(watchCue({...v,indicator:'right'},true).angle,35);
  for(const speed_kph of [null,0,16,55,120,220]){
    const lane=speed_kph>=55;
    assert.equal(watchCue({...v,speed_kph},true).angle,lane?270:320);
    assert.equal(watchCue({...v,speed_kph,indicator:'right'},true).angle,lane?90:35);
    assert.equal(watchCue({...v,speed_kph,turn_fast:!lane},true).angle,lane?320:270);   // the feed's steadier answer wins
  }
  const cue=watchCue({...v,gear:'R'},true);
  assert.equal(cue.angle,180);
  assert.equal(watchCue(v,false),null);
  for(const change of [{simulated:false},{link:'connecting'},{gear:null},
                        {indicator:'both'},{age_ms:1501},{age_ms:null}]){
    assert.equal(watchCue({...v,...change},true),null);
  }
  assert.match(describeWatch(cue,179,[person],true),/person in rear/);
  for(const [angle,ready] of [[0,true],[null,true],[180,false]]){
    assert.match(describeWatch(cue,angle,[person],ready),/unconfirmed/);
  }
  assert.doesNotMatch(describeWatch(cue,180,[],true),/clear|safe/);
});

test('the tablet log survives a restart, is bounded and tolerates unavailable storage',()=>{
  const storage={getItem(){return this.data;},setItem(k,v){this.data=v;}};
  const j=journal(storage);
  for(let n=0;n<72;n++)j.add('event '+n);
  const saved=journal(storage);
  assert.equal(saved.rows.length,64);assert.equal(saved.rows[0].text,'event 8');
  assert.deepEqual(Object.keys(saved.rows[0]),['wall_ms','text']);
  const unavailable=journal(null);unavailable.add('offline');
  assert.equal(unavailable.rows.length,1);
});

function scene(detections=[person],yaw_deg=0){
  const counts={};
  for(const d of detections)counts[d.name]=(counts[d.name]??0)+1;
  const r={generated_mono_ms:3000,camera:{frame_age_ms:80},vision_v1:{published_mono_ms:2920,detections},
    status:{camera:{status:'observing',counts},controller:{...head,yaw_deg,state:'READY',age_ms:30}}};
  r.observations=readVision(r);
  return r;
}

test('voice locates the person from head yaw and box center even when a car appears first',()=>{
  const r=scene([{...person,name:'car',x:.75},{...person,x:.09375,w:.56484375,h:1,y:0}],328.054);
  assert.equal(describeScene(r,30,2000),'I see one person about 40 degrees to my left. I also see a car.');
  assert.equal(describeScene(scene([person],359.5),20,2000),'I see one person straight ahead.');
  assert.equal(describeScene(scene([person],181),20,2000),'I see one person directly behind me.');
});

test('voice reports each direction in image order without identifying the speaker',()=>{
  const r=scene([{...person,x:.7},{...person,x:.1}]);
  assert.equal(describeScene(r,20,2000),'I see 2 people, one about 20 degrees to my left and one about 20 degrees to my right.');
  assert.match(describeScene(scene([...r.vision_v1.detections,person]),10,2000),/3 people.*leftmost.*rightmost/);
  assert.equal(describeScene(scene([]),20,2000),'Nothing in view.');
});

test('a pan, stale orientation, fault, unhomed head or pre-settle image uses frame position only',()=>{
  for(const patch of [{state:'PANNING'},{age_ms:540},{faults:['driver']},{reference_valid:false},{sensors_valid:false}]){
    const r=scene([{...person,x:.1}],90);
    Object.assign(r.status.controller,patch);
    assert.equal(describeScene(r,30,2000),'I see one person on the left of the picture.');
  }
  assert.equal(describeScene(scene(),5,2960),'I see one person near the center of the picture.');
  assert.equal(describeScene(scene(),950,2000),'My camera has no fresh picture.');
  assert.equal(describeScene(null,0,null),'My camera has no fresh picture.');
});
