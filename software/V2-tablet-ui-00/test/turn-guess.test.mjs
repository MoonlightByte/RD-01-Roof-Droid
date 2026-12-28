import assert from 'node:assert/strict';
import test from 'node:test';
import {VehicleFeed} from '../host/vehicle-feed.mjs';
import {RouteMemory} from '../host/route-memory.mjs';
import {watchCue} from '../public/copilot.mjs';

const cue=(f,t)=>{const v=f.snapshot(t);return watchCue({...v,link:'ok',age_ms:v.age.gear,values_assumed:false},false);};
function car(routes=null){
  const f=new VehicleFeed(routes);let t=1000;
  const put=(k,d)=>{f.put(k,d,t,t+200);t+=250;};
  const tick=(o={})=>{put('gear',{gear:o.gear??'D'});put('stalk',{indicator:o.lever??'off',tap:true});
    if(o.speed!==undefined)put('speed',{speed_kph:o.speed});
    if(o.steer!==undefined)put('angle',{steering_deg:o.steer,steering_rate:0});
    if(o.effort!==undefined)put('torque',{torque_nm:o.effort});
    return cue(f,t);};
  return {f,tick,now:()=>t};
}
test('a signal at road speed looks beside the car, and a slowing car changes it to the crosswalk once',()=>{
  const c=car();c.tick({speed:100});
  assert.deepEqual(c.tick({speed:100,lever:'left'}),{name:'Left lane',angle:270,view:'left'});
  assert.equal(c.tick({speed:50}).angle,270);                       // between the two limits: no change
  assert.equal(c.tick({speed:40}).angle,320);
  assert.equal(c.tick({speed:50}).angle,320);
  const slow=car();slow.tick({speed:20});assert.equal(slow.tick({speed:20,lever:'right'}).angle,35);
});
test('slow steering or steering effort starts a look with no signal, and straightening ends it',()=>{
  const c=car();assert.equal(c.tick({speed:12,steer:5}),null);
  assert.equal(c.tick({speed:12,steer:-35}).angle,35);
  assert.equal(c.f.snapshot(c.now()).turn_source,'steering');
  assert.equal(c.tick({speed:12,steer:-150}).angle,35);
  assert.equal(c.tick({speed:14,steer:-4}),null);
  const e=car();e.tick({speed:5,steer:0});assert.equal(e.tick({speed:5,effort:2}).angle,320);
  assert.equal(e.f.snapshot(e.now()).turn_source,'effort');
  for(const o of [{speed:60,steer:40},{speed:60,effort:3},{speed:10,steer:20},{speed:10,effort:1},{speed:10,steer:90,gear:'R'}]){
    const n=car();n.tick({speed:o.speed,gear:o.gear});assert.equal(n.tick(o)?.view==='rear'?null:n.f.turning(n.now()),null,JSON.stringify(o));
  }
  const unknown=car();assert.equal(unknown.tick({steer:90}),null);   // no speed reading, no guess
});
test('a guess never overrides the driver, and hazards block guesses',()=>{
  const c=car();c.tick({speed:10});c.tick({speed:10,lever:'left'});
  assert.equal(c.tick({speed:10,steer:-60}).angle,320);             // swinging wide before a left
  assert.equal(c.tick({speed:10,steer:80}).angle,320);
  assert.equal(c.tick({speed:10,steer:3}),null);                    // passed 45 degrees, then straight
  const g=car();g.tick({speed:10,steer:40});assert.equal(g.tick({speed:10,lever:'left'}).angle,320);   // the driver wins
  const h=car();h.tick({speed:10});h.f.put('lamps',{hazards:true,flashing:null},h.now(),h.now()+100);
  assert.equal(h.tick({speed:10,steer:90}),null);
});
// One trip: Park, then Drive at 36 km/h (10 m/s), turning at the listed metres.
function trip(routes,turns,{scale=1,watch=null}={}){
  const f=new VehicleFeed(routes);let t=0;const seen=[];
  f.put('gear',{gear:'P'},t,t+100);t+=500;f.put('gear',{gear:'D'},t,t+100);
  const end=turns.at(-1).m+60;
  for(let m=0;m<end;m+=5){
    t+=500/scale;f.put('gear',{gear:'D'},t,t+50);f.put('speed',{speed_kph:36*scale},t,t+50);
    const turn=turns.find(x=>m>=x.m&&m<x.m+40);
    f.put('angle',{steering_deg:turn?(turn.side==='left'?1:-1)*120:0,steering_rate:0},t,t+50);
    const v=f.snapshot(t+60);
    if(v.turn_source==='route'&&!seen.some(s=>s.side===v.turn&&m-s.m<100))seen.push({side:v.turn,m});
  }
  f.put('gear',{gear:'P'},t+500,t+600);
  return seen;
}
test('five matching trips teach the route; the sixth looks about five seconds early',()=>{
  const saved=[],routes=new RouteMemory({save:t=>saved.push(JSON.stringify(t))});
  const home=[{m:300,side:'left'},{m:700,side:'right'},{m:1500,side:'right'}];
  for(let i=0;i<5;i++)assert.deepEqual(trip(routes,home,{scale:1+(i-2)*.015}),[],'trip '+i);
  assert.equal(routes.trips.length,5);assert.equal(saved.length,5);
  assert.doesNotMatch(saved.at(-1),/lat|lon|time|home/);
  const seen=trip(routes,home);
  assert.deepEqual(seen.map(s=>s.side),['left','right','right']);
  for(const [i,s] of seen.entries())assert.ok(home[i].m-s.m>=30&&home[i].m-s.m<=75,JSON.stringify(s));   // 3 to 7.5 s early at 10 m/s
});
test('a different start, a wrong turn or a mixed history gives no route guess',()=>{
  const routes=new RouteMemory();
  const a=[{m:300,side:'left'},{m:700,side:'right'}],b=[{m:120,side:'right'},{m:900,side:'left'}];
  for(let i=0;i<5;i++){trip(routes,a);trip(routes,b);}
  assert.deepEqual(trip(routes,[{m:2000,side:'left'}]),[]);                       // two starts look alike until the first turn
  const afterFirst=trip(routes,a);assert.deepEqual(afterFirst.map(s=>s.side),['right']);
  assert.deepEqual(trip(routes,[{m:300,side:'right'},{m:700,side:'right'}]),[]);  // went the other way at the first corner
  assert.equal(new RouteMemory({trips:[[{side:'up',gap:3}],'x',[{side:'left',gap:40}]]}).trips.length,1);
  const far=new RouteMemory();for(let i=0;i<5;i++)trip(far,[{m:200,side:'left'},{m:2400,side:'right'}]);
  assert.deepEqual(trip(far,[{m:200,side:'left'},{m:2400,side:'right'}]).map(s=>s.side),['left']);   // too far to count metres
});
