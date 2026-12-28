// SIMULATED: these tests use the simulator's pretend car and dongle, not a real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CarLink,decode,carState} from '../host/carlink.mjs';
import {Station} from '../host/station.mjs';
import {SimCar} from '../../V2-simulator-00/src/car-sim.mjs';

function rig(){
  let t=1000;const clock=()=>t,car=new SimCar(clock);let saved;
  const link=new CarLink({clock,bluetooth:car.bluetooth,dongle:car.dongle,save:p=>{saved=p;}});
  return {car,link,tick:ms=>{t+=ms;},saved:()=>saved,clock};
}
test('decodes the three reads',()=>{
  assert.deepEqual(decode('speed',Uint8Array.of(1,244)),{speed_kph:50});
  assert.equal(decode('gear',Uint8Array.of(9)).gear,null);
  assert.equal(decode('doors',Uint8Array.of(1,0,0,0,0,0,0,1)).driver_door_open,true);
  assert.equal(carState({gear:'P',speed_kph:0}),'parked');assert.equal(carState({gear:'D',speed_kph:0}),'stopped');
  assert.equal(carState({gear:'R',speed_kph:4}),'reversing');assert.equal(carState({gear:null,speed_kph:0}),null);
});
test('pairing needs the dongle button, then values arrive',async()=>{
  const {car,link,saved}=rig();
  assert.equal(link.snapshot().link,'not_set_up');
  assert.equal((await link.search()).some(d=>d.name.startsWith('OBDLink')),false);
  car.pressButton();const found=await link.search(),dongle=found.find(d=>d.name.startsWith('OBDLink'));
  await assert.rejects(link.pair(found.find(d=>d!==dongle).address),/not an OBD dongle/);
  await link.pair(dongle.address);assert.equal(saved().address,dongle.address);
  car.set({gear:'P'});await link.poll();
  const s=link.snapshot();assert.equal(s.link,'ok');assert.equal(s.state,'parked');assert.equal(s.driver_door_open,false);
});
test('test reports each step and stops at the first failure',async()=>{
  const {car,link}=rig();
  assert.deepEqual((await link.test()).steps.map(s=>s.ok),[true,false]);
  car.pressButton();await link.search();await link.pair(link.found[0].address);
  car.set({awake:false});let r=await link.test();assert.equal(r.ok,false);assert.equal(r.steps.at(-1).name,'Car answers');
  car.set({awake:true,gear:'R',speed_kph:3});r=await link.test();assert.equal(r.ok,true);assert.match(r.steps.find(s=>s.name==='Gear').detail,/^R/);
  car.set({plugged:false});r=await link.test();assert.equal(r.steps.at(-1).name,'Dongle answers');assert.equal(r.ok,false);
  car.set({radio:false});assert.equal((await link.test()).steps.length,1);
});
test('stale or missing values are shown as unknown',async()=>{
  const {car,link,tick}=rig();car.pressButton();await link.search();await link.pair(link.found[0].address);
  await link.poll();tick(4000);assert.equal(link.snapshot().gear,null);assert.equal(link.snapshot().state,null);
  car.set({plugged:false});await link.poll();assert.equal(link.snapshot().link,'no_dongle');
  car.set({plugged:true,awake:false});await link.poll();assert.equal(link.snapshot().state,'asleep');
});
test('station mode follows the car and keeps a sleep watch',async()=>{
  const {car,link,tick,clock}=rig();car.pressButton();await link.search();await link.pair(link.found[0].address);
  const frame=names=>({published_mono_ms:clock(),inference_valid:true,detections:names.map(name=>({name,confidence:.9,x:.4,y:.4,w:.1,h:.2}))});
  const store={camera:null,snapshot(){return {controller:null,camera:{counts:Object.fromEntries((this.camera?.detections??[]).map(d=>[d.name,1]))}};}};
  const station=new Station({store,control:null,clock,car:link});
  station.setMode('parked');assert.equal(station.mode.source,'pilot');
  car.set({gear:'D',speed_kph:30});await link.poll();station.observe();assert.deepEqual([station.mode.value,station.mode.source],['under_way','car']);
  assert.throws(()=>station.setMode('parked'),/follows the car/);
  car.set({gear:'P',speed_kph:0});await link.poll();station.observe();assert.equal(station.mode.value,'parked');
  car.set({awake:false});await link.poll();station.observe();assert.equal(station.mode.value,'asleep');
  store.camera=frame(['person']);station.observe();tick(2000);store.camera=frame(['person']);station.observe();
  assert.equal(station.report().sleep_watch.count,1);                       // same visit, counted once
  tick(11000);store.camera=frame(['person','bicycle']);station.observe();
  assert.equal(station.report().sleep_watch.count,2);                       // person again after a gap, as a possible cyclist
  car.set({awake:true});await link.poll();station.observe();
  const w=station.report().sleep_watch;assert.equal(station.mode.value,'parked');assert.notEqual(w.to_wall_ms,null);
  car.set({plugged:false});await link.poll();station.observe();assert.deepEqual([station.mode.value,station.mode.source],['under_way','default']);
});
test('sentry: a car that wakes while locked raises an alert and the host looks at the open door',async()=>{
  const {car,link,clock,tick}=rig();car.pressButton();await link.search();await link.pair(link.found[0].address);
  const sent=[];let held=null,ctl={state:'UNHOMED',boot:'b',faults:[],reference_valid:false};
  const control={snapshot:()=>({session_active:Boolean(held),can_acquire:!held,actions:{yaw:Boolean(held)},operation:sent.length?{status:'completed'}:null}),
    acquire:()=>{held='L';return {lease:'L'};},renew:()=>({}),release:()=>{held=null;},command:c=>{sent.push(c.argument_mdeg/1000);}};
  const store={camera:null,snapshot:()=>({controller:ctl,camera:{counts:{}}})};
  const station=new Station({store,control,clock,car:link});
  const step=async()=>{await link.poll();station.observe();tick(200);};
  car.set({gear:'P',locked:true});await step();car.set({awake:false});await step();assert.equal(station.mode.value,'asleep');
  car.set({awake:true});await step();
  assert.equal(station.mode.alert,true);assert.equal(station.report().sentry.bearing_deg,null);
  assert.equal(held,null,'unattended alert cannot start homing');
  ctl.state='READY';await step();assert.equal(held,null,'reference required');
  ctl.reference_valid=true;
  for(let i=0;i<4;i++)await step();assert.equal(held,'L');assert.equal(sent[0],90);       // no direction known: starts a look around
  car.set({rear_passenger_door:true});for(let i=0;i<3;i++)await step();
  assert.equal(station.report().sentry.source,'rear passenger door');assert.equal(sent.at(-1),120);
  station.setAuto(false);await step();assert.equal(held,null,'driver switched the droid off: controls released');
  station.setAuto(true);const before=sent.length;
  car.set({locked:false});for(let i=0;i<3;i++)await step();                                  // driver is back
  assert.equal(station.report().sentry,null);assert.equal(station.mode.value,'parked');assert.equal(held,null);assert.equal(sent.length,before);
  const names=station.report().sleep_watch.sightings.map(s=>s.name);
  assert.deepEqual(names,['car woke while locked','rear passenger door opened']);
});
