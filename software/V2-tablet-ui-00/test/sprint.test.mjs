import test from 'node:test';
import assert from 'node:assert/strict';
import {Guidance} from '../public/pilot.mjs';
import {describe} from '../public/socal.mjs';
import {commute,day,Recorder,empty,freshGPS} from '../public/journey.mjs';
const street=describe([{x:0,y:0},{x:1000,y:0},{x:1000,y:8},{x:0,y:8}],null,[]);
const gps={precision:8,speed:10,course:90};
test('nearby return street cannot steal progress, even at a crossing',()=>{
 const g=new Guidance();
 assert.equal(g.match(street,0,{x:24,y:7},gps,1000).d,24);
 assert.equal(g.match(street,24,{x:700,y:0},gps,2000).status,'Checking position');
 assert.equal(g.match(street,24,{x:34,y:0},gps,3000).d,34);
 assert.equal(street.nearest({x:30,y:7},0,Infinity,90).d,30);
});
test('loss interrupts evidence and misses must persist before rerouting with cooldown',()=>{
 const g=new Guidance(),miss=t=>g.match(street,0,{x:40,y:150},gps,t).retry;
 assert.ok(!miss(1000)&&!miss(2200));g.pause();
 assert.ok(!miss(4000)&&!miss(5000)&&!miss(6000));
 assert.ok(miss(7000)&&!miss(8000)&&!miss(9000));
 assert.equal(g.match(street,0,{x:55,y:2},gps,10000).lost,false);
 assert.equal(g.misses,0);
});
test('spoken cues are retried when busy and each distance band plays once',()=>{
 const g=new Guidance(),out=[],turn={kind:'Left',d:300,road:'Test St'};
 g.cue(turn,100,10,()=>false);
 for(const p of [0,100,150,260,275,280])g.cue(turn,p,10,t=>out.push(t));
 for(const p of [250,285,295])g.cue({kind:'Arrive',d:310},p,0,t=>out.push(t));
 assert.equal(out.length,3);assert.match(out[1],/left onto Test St/);assert.match(out[2],/destination/);
});
test('phone replay at four-second intervals persists one journey and no raw fixes',()=>{
 const log=empty(),r=new Recorder(log);
 for(let i=0;i<51;i++){
   const at=100000+i*4000,fix=freshGPS({age:0,stamp:at,x:1000+Math.min(i,8)*50,y:1000,precision:7,speed:i>0&&i<8?12:0});
   for(let j=0;j<2;j++)r.update({at,fix,place:i<3?'work':'home'});
 }
 assert.equal(log.history.length,1);assert.equal(log.history[0].to,'home');
 assert.ok(log.history[0].mi<.25);assert.ok(!JSON.stringify(log).includes('"x"'));
 assert.equal(freshGPS({age:8001,stamp:1,x:100,y:100,precision:1}),null);
});
test('suggestions require distinct days and ignore gaps, ties and prior dismissals',()=>{
 const log=empty(),at=new Date(2026,11,21,17,0).getTime(),places={work:{},store:{},home:{}};
 const drive=(n,to='store')=>({from:'work',to,at:at-86400000*7*n+1200000,minutes:20});
 const ask=()=>commute(log,'work',places,at);
 log.history=[drive(1),drive(1),{...drive(3),gap:true}];assert.equal(ask().destination,'home');
 log.history.push(drive(2));assert.equal(ask().destination,'store');assert.match(ask().reason,/20 minutes/);
 log.history.push(drive(3,'home'),drive(4,'home'));assert.equal(ask(),null);
 log.prompts={work:day(at)+'/work'};log.history=[];assert.equal(ask(),null);
});
import {SimCar} from '../../V2-simulator-00/src/car-sim.mjs';
import {CarLink} from '../host/carlink.mjs';
import {vehicle} from '../public/journey.mjs';
import {pairClassic,classic} from '../host/bluez.mjs';
import {EventEmitter} from 'node:events';
test('Classic endpoint handles split PIN prompt only on selected address',async()=>{
 const addr='12:34:56:78:90:AB';
 assert.throws(()=>classic('vLinker MC-iOS'));
 assert.ok(classic('vLinker MC-Android'));
 const proc=new EventEmitter(),sent=[];
 proc.stdin=new EventEmitter();proc.stdin.write=v=>sent.push(v);
 proc.stdout=new EventEmitter();proc.stderr=new EventEmitter();
 const done=pairClassic(addr,()=>proc);
 for(const line of ['Attempting to pair with device '+addr+'\n','Enter PI','N code:','Enter PIN code:','Pairing successful'])proc.stdout.emit('data',line);
 proc.emit('close');await done;assert.equal(sent.length,1);
});
test('simulated BMW telemetry, throttling, sleep and reconnection',async()=>{
 let t=1;const clock=()=>t,car=new SimCar(clock);
 const link=new CarLink({clock,adaptive:true,bluetooth:car.bluetooth,dongle:car.dongle});
 car.pressButton();await link.search();await link.pair(link.found[0].address);
 const report=()=>({simulation:true,car:car.telemetry(link.snapshot())});
 car.set({gear:'D',speed_kph:28,steering_deg:-26,indicator:'left',soc_pct:51,battery_c:35,energy_kwh:45});
 await link.poll();assert.equal(vehicle(report()).soc,51);assert.equal(vehicle({...report(),simulation:false}),null);
 assert.equal(report().car.steering_deg,-26);assert.equal(report().car.indicator,'left');
 car.set({gear:'R'});t+=200;await link.poll();assert.equal(report().car.gear,'D');
 t+=300;await link.poll();assert.equal(report().car.state,'reversing');
 car.set({gear:'P',speed_kph:0,locked:true,driver_door:true,charging:true,battery_fault:true});
 t+=500;await link.poll();let data=report().car;assert.ok(data.charging&&data.battery_fault&&data.locked&&data.driver_door_open);
 car.set({awake:false});t+=1000;await link.poll();assert.equal(report().car.soc_pct,undefined);
 t+=1000;await link.poll();car.set({awake:true});t+=1500;await link.poll();assert.equal(report().car.state,'asleep');
 t+=500;await link.poll();assert.equal(report().car.state,'parked');
 assert.throws(()=>car.set({soc_pct:101}));
});
import {checks,FollowUp,tripReport} from '../public/pilot.mjs';
test('follow-ups requery one subject for 30 s and never repeat an action',()=>{
 const m=new FollowUp();m.ask('do you see a person',0);
 assert.equal(m.ask('what about now',4000),'do you see a person');
 assert.equal(m.ask('what about now',30000),null);
 m.ask('status',31000);m.ask('look left',32000);assert.equal(m.ask('what about now',33000),null);
});
test('startup and journey voice report missing evidence explicitly',()=>{
 assert.match(checks({online:false}),/No live/);
 assert.match(checks({online:true,controller:{faults:['driver']},car:{fitted:true,values_assumed:true,age_ms:40,link:'ok'}}),/Head fault.*unverified/);
 assert.match(tripReport({mi:14,minutes:20,gap:true}),/missing/);
});
import {Station} from '../host/station.mjs';
test('a real unverified gear or sleep report cannot switch the station mode',()=>{
 for(const state of ['parked','asleep']){
   const station=new Station({clock:()=>10,control:null,car:{snapshot:()=>({values_assumed:true,state})}});
   station.followCar(10,null);
   assert.equal(station.mode.value,'under_way');assert.equal(station.mode.source,'default');
   assert.equal(station.watch,null);
 }
});
test('forget during an outstanding read cannot restore stale gear or issue another read',async()=>{
 let finish,calls=0;
 const link=new CarLink({clock:()=>20,adaptive:true,saved:{address:'A'},bluetooth:{forget:async()=>{}},
   dongle:{request:()=>{calls++;return new Promise(ok=>{finish=ok})}}});
 const pending=link.poll();await link.forget();finish(Uint8Array.of(1));await pending;
 assert.equal(calls,1);assert.equal(link.snapshot().link,'not_set_up');assert.equal(link.snapshot().gear,null);
});
test('different device in Classic dialogue receives no pairing response',async()=>{
 const proc=new EventEmitter(),sent=[];
 proc.stdin=new EventEmitter();proc.stdin.write=v=>sent.push(v);
 proc.stdout=new EventEmitter();proc.stderr=new EventEmitter();proc.kill=()=>proc.emit('close');
 const done=pairClassic('12:34:56:78:90:AB',()=>proc);
 proc.stdout.emit('data','Attempting to pair with device 13:34:56:78:90:AB\nEnter PIN code:');
 await assert.rejects(done);assert.deepEqual(sent,[]);
});
