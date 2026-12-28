import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SceneMemory,Evidence,Discoveries,filterScene,categories,singular,spoken} from '../public/scene.mjs';
import {readVision,observations} from '../public/copilot.mjs';
import {ObservationStore} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {VisionFeed} from '../host/vision-feed.mjs';
import {Station} from '../host/station.mjs';
const file=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const box=(name,i=0)=>({name,confidence:.92,x:i*50,y:100,w:34,h:90});
function rig(){
  let now=1000,n=0;
  const clock=()=>now,store=new ObservationStore(clock);
  const station=new Station({store,clock,car:{snapshot:()=>({state:'asleep'})}});
  const feed=new VisionFeed({store,clock,scene:station.scene});
  function send(names,elapsed=100,valid=true){
    now+=elapsed;
    const f={schema:1,width:1280,height:720,sequence:++n,source:'test',published_mono_ms:now,
      inference_valid:valid,detections:names.map(box)};
    if(n===1)assert.equal(store.ingestCamera(Buffer.from(JSON.stringify({...f,sequence:0}))),false);
    assert.ok(store.ingestCamera(Buffer.from(JSON.stringify(f))));
    station.scene.update(store.camera,now);
    station.observe();
    return station.report(true);
  }
  return {send,station,feed,clock};
}
const read=(m,r)=>m.update(r,readVision(r),observations);
test('category map and local Android speech vocabulary match the camera',()=>{
  assert.deepEqual(categories,JSON.parse(file('../lab/labels.json')).filter(n=>n!=='-'));
  assert.equal(new Set(categories).size,80);
  assert.deepEqual([...file('../../V2-tablet-app-00/src/org/rd01/copilot/SceneWords.java').matchAll(/"([^"]+)"/g)].map(a=>a[1]),categories.map(spoken));
});
test('all 80 across four batches, no change in driving reports, 20 boxes maximum',()=>{
  for(let i=0;i<80;i+=20){
    const names=categories.slice(i,i+20),{send,feed,clock}=rig(),m=new SceneMemory();
    for(let n=0;n<2;n++)assert.deepEqual(read(m,send(names)),[]);
    const r=send(names);
    assert.equal(readVision(r).length,i?0:6);
    const all=read(m,r);
    assert.deepEqual(new Set(all.map(b=>b.name)),new Set(names));
    assert.equal(feed.record('all')[16],20);
    assert.equal(feed.record('bridge')[16],i?0:6);
    assert.equal(feed.record('road')[16],filterScene(all,'road').length);
    for(const name of names){
      assert.match(m.answer('do you see '+singular(spoken(name)),clock()),/^I see/);
      assert.match(m.answer('where is the '+spoken(name),clock()),/^I see/);
    }
  }
});
test('replayed polls, aliases, unknown labels, loss and new source cannot confirm sightings',()=>{
  const e=new Evidence(),f={sequence:1,source:'a',inference_valid:true,published_mono_ms:5,detections:[box('dog'),box('dog'),box('-'),box('__proto__'),{...box('cat'),confidence:.64}]};
  for(let i=0;i<4;i++)assert.deepEqual(e.update(f,6),{});
  e.update({...f,sequence:2},6);
  assert.deepEqual(e.update({...f,sequence:3},7),{dog:2});
  assert.deepEqual(e.update({...f,sequence:4,source:'b'},7),{});
  assert.deepEqual(e.update(f,1006),{});
  assert.deepEqual(e.update(null,8),{});
});
test('legacy tablet fallback, recent history, expiry, link loss, no unrelated command handling',()=>{
  const {send,clock}=rig(),m=new SceneMemory();
  for(let i=0;i<3;i++){const r=send(['backpack']);delete r.scene_v1;read(m,r);read(m,r);}
  assert.equal(m.events.length,1);
  assert.match(m.answer('do you see my backpack',clock()),/left/);
  for(let i=0;i<20;i++)read(m,send([]));
  assert.match(m.answer('what changed',clock()),/left view/);
  assert.match(m.answer('where is my backpack',clock()),/recently/);
  assert.match(m.answer('what changed',clock()+1200),/fresh/);
  assert.equal(m.answer('look left',clock()),null);
  for(let i=0;i<32;i++)read(m,send([],1000));
  assert.equal(m.events.length,0);
  read(m,send([],100,false));assert.equal(m.at,null);
});
test('watch counts continuous sightings once and records departures only after valid absence',()=>{
  const {station,send}=rig();
  for(let i=0;i<6;i++)send(['dog','backpack']);
  const events=()=>station.report().sleep_watch.sightings.map(s=>s.change);
  assert.deepEqual(events(),['appeared']);
  send([],12000);assert.deepEqual(events(),['appeared']);
  for(let i=0;i<10;i++)send([],1000);
  assert.deepEqual(events(),['appeared','left']);
  for(let i=0;i<3;i++)send(['dog']);
  send([],100,false);send([],11000);
  assert.deepEqual(events(),['appeared','left','appeared']);
});
test('collection stores categories once without frames, timestamps or identifiers',()=>{
  let value=null,writes=0;
  const storage={getItem:()=>value,setItem:(_,v)=>{value=v;writes++;}};
  const c=new Discoveries(storage);
  c.add([box('dog'),box('unknown')]);c.add([box('dog')]);
  assert.equal(writes,1);assert.equal(value,'["dog"]');
  const reload=new Discoveries(storage);assert.equal(reload.items.size,1);
  reload.clear();assert.equal(value,'[]');
});
