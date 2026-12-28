import {test} from 'node:test';
import assert from 'node:assert/strict';
import {vehicle,Recorder,load,empty,freshGPS,locate,profile,clearMap,detectColour,consumption,zone} from '../public/journey.mjs';
import {routing} from '../public/routes.mjs';

const place={home:{x:5680,y:13280},work:{x:20850,y:6900}};
const car=(odo=1,energy=8,soc=44,parked=false)=>({odo,energy,soc,parked,gear:parked?'P':'D',speed:parked?0:25});
const point=stamp=>({x:9000,y:11450,precision:7,age:20,speed:0,stamp});
const start=Date.parse('2026-12-14T12:00:00');
function trip(rec,n,seen=[],from='home',to='work',energy=2.75,day=Math.floor(n/2)){
  const at=start+day*86400000+n*90000;
  for(let i=0;i<24;i++)rec.update({at:at+i*1000,car:car(),fix:point(i*1000),place:from,forecast:32,seen});
  let end;
  for(let i=24;i<28;i++)end=rec.update({at:at+i*1000,car:car(1.4,8+energy,33,true),fix:point(i*1000),place:to});
  return end.trip;
}
test('only fresh Park authorizes games and the first-start check',()=>{
  const car={link:'ok',age_ms:200,gear:'P',speed_kph:0,values_assumed:false};
  const r={car,mode:{value:'parked'}};
  assert.equal(vehicle(r).parked,true);
  for(const f of [{gear:'D'},{age_ms:-10},{age_ms:null},{values_assumed:true},{simulated:true},{speed_kph:1},{speed_kph:null},{link:'connecting'}])
    assert.ok(!vehicle({...r,car:{...car,...f}})?.parked);
  assert.ok(!vehicle({...r,mode:{value:'under_way'}}).parked);
  assert.equal(vehicle(r,1350),null);
  assert.equal(vehicle({...r,simulation:true}),null);
});
test('separate freshness and verification for charge, odometer and energy',()=>{
  const c={gear:'D',age_ms:20,link:'ok',values_assumed:false,soc_pct:42,soc_age_ms:50,energy_kwh:10,odometer_mi:4};
  assert.equal(vehicle({car:c}).soc,null);
  c.soc_verified=true;
  assert.equal(vehicle({car:c}).soc,42);
  assert.equal(vehicle({car:c}).energy,null);
  assert.equal(vehicle({car:c}).odo,null);
  c.soc_age_ms=9800;
  assert.equal(vehicle({car:c},201).soc,null);
});
test('five normal commutes, two daily awards, single patch, 4–3, persistent unlocks',()=>{
  const log=empty();const rec=new Recorder(log);log.points=25;
  for(let i=0;i<5;i++){
    const done=trip(rec,i,[i===1?'':'Blue car',[0,1,3].includes(i)?'White truck':'']);
    assert.equal(done.award,5);assert.equal(done.fresh.length,i?0:1);
    assert.deepEqual(done.patches,i===4?['Arlington']:[]);
  }
  assert.equal(log.points,50);assert.equal(log.visits.Arlington,5);assert.deepEqual(log.lastRound.scores,[4,3]);
  assert.equal(log.blue,true);assert.equal(log.round.length,0);
  assert.deepEqual(load({getItem:()=>JSON.stringify(log)},'key'),log);
  clearMap(log);assert.equal(log.cells.length,0);assert.equal(log.history[0].patches.length,0);
  assert.equal(log.points,50);
});
test('no points past two per day and no camera round without usable frames',()=>{
  const rec=new Recorder(empty());for(let i=0;i<4;i++)trip(rec,i,null,'home','work',0,0);
  assert.equal(rec.log.points,10);assert.equal(rec.log.round.length,0);
  assert.equal(rec.log.history[0].eff,null);
});
test('only same direction measured trips set efficiency and return cost',()=>{
  const rec=new Recorder(empty());
  trip(rec,0,[],'home','work',.1);trip(rec,1,[],'work','home',.2);
  const t=trip(rec,2,[],'home','work',.16);
  assert.ok(Math.abs(t.baseline-4)<.001);assert.ok(Math.abs(t.eff-2.5)<.001);
  assert.equal(profile(rec.log,'work','home').cost,11);
  assert.equal(consumption(null,12,rec.log.config),null);
  assert.equal(consumption(60,10,{capacity:20,eff:5}),50);
});
test('restart in Park cannot credit a second arrival',()=>{
  const rec=new Recorder(empty());trip(rec,0);
  const again=new Recorder(load({getItem:()=>JSON.stringify(rec.log)}));
  for(let i=0;i<9;i++)again.update({at:start+60000+i*1000,car:car(10,20,30,true)});
  assert.equal(again.log.history.length,1);assert.equal(again.log.points,5);
});
test('uncertain and stale location do not reveal or match',()=>{
  assert.equal(freshGPS({...point(5),age:8001}),null);
  assert.equal(locate({...point(8),...place.home,precision:41},place),null);
  assert.equal(locate({...point(8),...place.home},place),'home');
  assert.equal(zone({x:-1,y:100}),null);
});
test('GPS gaps leave coverage gaps and do not create a jump in mileage',()=>{
  const rec=new Recorder(empty());
  for(const [i,x] of [[0,5400],[20,20850]])rec.update({at:start+i*1000,fix:{...point(i*1000),speed:15,x}});
  assert.equal(rec.log.active.gap,true);assert.equal(rec.log.active.miles,0);
  assert.equal(rec.log.active.cells.length,2);
  const json=JSON.stringify(rec.log);
  for(const k of ['"x":','"y":','stamp','yaw','image','plate'])assert.ok(!json.includes(k));
});
test('missing gear never settles an OBD trip and a short stop cannot double count it',()=>{
  const rec=new Recorder(empty());
  rec.update({at:start,car:car()});
  rec.update({at:start+20000,car:car(1.2,9,40,true)});
  rec.update({at:start+21000,car:null,fix:point(0)});
  rec.update({at:start+25000,car:car(1.2,9,40,true)});
  assert.equal(rec.log.history.length,0);
});
test('motion without OBD can complete with continuous stationary fixes',()=>{
  const rec=new Recorder(empty());
  for(let i=0;i<180;i++)rec.update({at:start+i*1000,fix:{...point(i*1000),x:7200+Math.min(i,22)*16,speed:i<22?14:0}});
  assert.equal(rec.log.history.length,1);assert.equal(rec.log.history[0].eff,null);
});
test('three colour classes reject dark neutral samples',()=>{
  assert.equal(detectColour([41,70,177,255]),'Blue');
  assert.equal(detectColour([230,240,232,255]),'White');
  assert.equal(detectColour([210,94,65,255]),'Red');
  assert.equal(detectColour([90,91,92,255]),null);
});
test('Riverside planning estimates, filtered detours, off-region rejection',()=>{
  const plan=routing(place.home,place.work,'dc');
  assert.ok(plan.travel>10&&plan.travel<12&&plan.line.length>2&&plan.list.length);
  assert.ok(plan.list.every(s=>s.dc&&s.delta>=0));
  assert.equal(routing({...place.home,x:-50},place.work).travel,null);
});

test('work departure suggests home once, morning departure suggests work and requires both pins',async()=>{
  const {commute}=await import('../public/journey.mjs');
  const log=empty(),when=new Date(2026,11,16,17,30).getTime();
  const ask=commute(log,'work',place,when);
  assert.equal(ask.destination,'home');
  assert.equal(commute(log,'home',place,when),null);
  assert.equal(commute(log,'work',{work:place.work},when),null);
  assert.equal(commute(log,null,place,when),null);
  log.prompts={work:ask.key};
  assert.equal(commute(log,'work',place,when+60000),null);
  assert.equal(commute(log,'work',place,when+86400000).destination,'home');
  assert.equal(commute(log,'home',place,when-9*3600000).destination,'work');
});
test('time matched commutes prefer a repeated corridor and do not count interrupted trips',async()=>{
  const {routine,commute}=await import('../public/journey.mjs');
  const now=new Date(2026,11,16,10,0).getTime(),log=empty();
  const sample=(ago,mins,trace,gap=false)=>({at:now-ago+mins*60000,from:'work',to:'home',minutes:mins,trace,gap});
  log.history=[sample(86400000,30,[1,6,9,10]),sample(2*86400000,38,[2,7,8,10]),
    sample(7*86400000,90,[150,300],true),sample(7*86400000-4*3600000,92,[200,212])];
  const stats=routine(log,'work','home',now);
  assert.deepEqual([stats.minutes,stats.repeat,stats.count,stats.timed],[34,2,2,true]);
  assert.equal(commute(log,'work',place,now).destination,'home');
  clearMap(log);assert.equal(routine(log,'work','home',now).trace,null);
});
test('network-only data ignores stationary jitter and starts only after consistent progress',()=>{
  const rec=new Recorder(empty());
  const ping=(i,x)=>rec.update({at:start+i*2000,fix:{...point(i*2000),x,speed:null}});
  for(let i=0;i<12;i++)ping(i,5000+i%5);
  assert.equal(rec.log.active,null);
  for(let i=12;i<34;i++)ping(i,5000+(i-11)*30);
  assert.ok(rec.log.active?.miles>.1);
  for(let i=34;i<120;i++)ping(i,5660);
  assert.equal(rec.log.history.length,1);
  assert.ok(rec.log.history[0].trace.length>=1);
  assert.ok(!JSON.stringify(rec.log).includes('"x"'));
});
