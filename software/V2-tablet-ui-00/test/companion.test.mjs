import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Station,makeStationServer} from '../host/station.mjs';
import {Companion} from '../host/companion.mjs';
import {CarLink} from '../host/carlink.mjs';

const person=(x=.68)=>({name:'person',x,y:.1,w:.2,h:.45,confidence:.9});
const vehicle=(overrides={})=>({link:'ok',fitted:true,gear:'D',speed_kph:0,indicator:'off',state:'stopped',age_ms:10,values_assumed:false,...overrides});
function rig({vehicle=null,active=true}={}){
  let t=10000;
  const c={boot:'00000011',state:'READY',temperature_valid:true,onchip_temperature:true,temperature_c:25,age_ms:10,
    faults:[],reference_valid:true,yaw_deg:0,hall_ready:true,sensors_valid:true};
  const motor={boot:c.boot,ok:true},calls=[];
  const store={snapshot:()=>({controller:c,camera:{status:'observing',counts:{}}}),
    camera:{source:'cam',sequence:1,published_mono_ms:t,inference_valid:true,detections:[]}};
  const station=new Station({store,clock:()=>t,control:null,car:vehicle?{snapshot:()=>vehicle}:null});
  const control={
    snapshot:()=>({actions:{yaw:true},can_acquire:!control.lease,operation:control.op}),
    acquire:()=>{control.lease={id:'owner'};calls.push('enable');return {lease:'owner'};},
    renew:id=>assert.equal(id,'owner'),revoke:()=>{control.lease=null;},
    command:r=>{
      calls.push(r.action==='STOP'?'stop':r.argument_mdeg/1000);
      if(r.action==='STOP')control.lease=null;
      else c.yaw_deg=r.argument_mdeg/1000;
      control.op={request_id:r.request_id,status:'completed'};
    }
  };
  const port={control,driver:()=>motor,qualified:()=>true};
  const b=station.companion=new Companion(station,{random:()=>.8,port:active?port:null});
  const tick=(dt=200,boxes=[])=>{
    t+=dt;
    Object.assign(store.camera,{sequence:store.camera.sequence+1,published_mono_ms:t,detections:boxes});
    station.observe();b.tick();
  };
  const arm=()=>{
    const {token}=b.request({action:'prepare'});
    const result=b.request({action:'start',clear:true,token});
    tick();return result.token;
  };
  const mode=mode=>b.request({action:'mode',mode});
  tick();return {b,station,store,c,motor,port,control,calls,tick,arm,mode};
}

test('preview is passive, three distinct stable frames, attention, absence and wake',()=>{
  const {b,mode,tick,store,calls}=rig({active:false});
  mode('desk');assert.equal(b.cue.kind,'wake');
  assert.throws(()=>b.request({action:'prepare'}),/passive/);
  tick(200,[person()]);b.tick();b.tick();assert.equal(b.present,false);
  tick(200,[person(.1)]);tick(200,[person()]);tick(200,[person()]);assert.equal(b.present,false);
  tick(200,[person()]);assert.equal(b.state,'attentive');
  for(let i=0;i<10;i++)tick(200,[person()]);
  assert.equal(b.events.length,1);
  b.request({action:'sleep'});tick(200,[person()]);assert.equal(b.state,'asleep');
  tick(3200);for(let i=0;i<3;i++)tick(200,[person()]);
  assert.equal(b.state,'attentive');assert.deepEqual(calls,[]);
  store.camera.inference_valid=false;b.tick();assert.equal(b.state,'checking');
});

test('varied idle glance, survey, quiet, sleep, voice wake and no spontaneous arming',()=>{
  const {b,tick,mode,calls}=rig();mode('desk');
  tick(40000);tick();assert.equal(b.cue.kind,'glance');assert.ok(b.cue.deg>0);
  tick(3000);assert.equal(b.cue.deg,0);
  b.request({action:'survey'});assert.equal(b.cue.kind,'survey');
  tick(2500);assert.equal(b.cue.deg,-22);tick(2100);assert.equal(b.cue.deg,0);
  tick(111000);assert.equal(b.state,'quiet');tick(200000);assert.equal(b.state,'asleep');
  b.request({action:'call'});assert.equal(b.cue.kind,'answer');assert.equal(b.state,'curious');
  assert.deepEqual(calls,[]);
});

test('start is explicit, recent, bound to boot and never restored',()=>{
  const {b,c,calls,mode,tick,arm}=rig();mode('desk');
  const prep=b.request({action:'prepare'});
  assert.throws(()=>b.request({action:'start',clear:true,token:'other'}));
  const old=b.request({action:'prepare'});tick(7200);
  assert.throws(()=>b.request({...old,action:'start',clear:true}));
  const before=b.request({action:'prepare'});c.boot='00000022';
  assert.throws(()=>b.request({...before,action:'start',clear:true}));c.boot='00000011';
  assert.throws(()=>b.request({...prep,action:'start',clear:true}));
  assert.deepEqual(calls,[]);
  const token=arm();
  assert.throws(()=>b.request({action:'view',token:'wrong',view:'left'}));
  assert.throws(()=>b.request({action:'view',token,bearing:360}));
  b.request({action:'stop'});tick();
  assert.throws(()=>b.request({action:'keep',token}));
  assert.deepEqual(calls,['enable','stop']);
  assert.doesNotMatch(JSON.stringify(b.snapshot()),new RegExp(token));
});

for(const [name,disrupt] of Object.entries({
  camera:r=>{r.store.camera.published_mono_ms-=800;},
  temperature:r=>{r.c.temperature_c=41;},
  driver:r=>{r.motor.otpw=true;},
  stale:r=>{r.c.age_ms=400;},
  fault:r=>{r.c.faults=['driver'];},
  supervision:r=>{r.tick(800);},
  reboot:r=>{r.c.boot='00000022';},
  reference:r=>{r.c.reference_valid=false;},
  calibration:r=>{r.port.qualified=()=>false;}
})){
  test('motion stops on '+name+' and cannot auto-resume',()=>{
    const r=rig();r.mode('desk');r.arm();disrupt(r);r.b.tick();r.tick();
    assert.deepEqual(r.calls,['enable','stop']);assert.equal(r.b.snapshot().active,false);
  });
}

test('views span the circle in Park, Neutral and Drive, including unknown speed. Reverse wins',()=>{
  for(const gear of ['P','D','N','R'])for(const speed_kph of [0,8,16,95,155,null]){
    if(gear==='P'&&speed_kph!==0)continue;
    const car=vehicle({speed_kph,gear,indicator:'right',state:gear==='P'?'parked':'moving'});
    const r=rig({vehicle:car});r.arm();
    const lane=speed_kph>=55;                        // road speed: beside the car
    assert.equal(r.calls.at(-1),gear==='R'?180:lane?90:35);
    car.indicator='left';r.tick();
    assert.equal(r.calls.at(-1),gear==='R'?180:lane?270:320);
  }
});

test('no cue from provisional telemetry, manual views work, loss of verified feed stops',()=>{
  const car=vehicle({gear:'R',values_assumed:true});
  const {b,arm,tick,calls}=rig({vehicle:car});const token=arm();
  assert.deepEqual(calls,['enable']);
  b.request({action:'view',token,bearing:315});assert.equal(calls.at(-1),315);
  car.values_assumed=false;tick();assert.equal(calls.at(-1),180);
  car.age_ms=2000;tick();assert.equal(calls.at(-1),'stop');
});

test('idle in Drive remains driving. Exit then lock prompts sentry, unlock restores parked',()=>{
  const car=vehicle();
  const r=rig({vehicle:car});assert.equal(r.b.mode,'driving');
  Object.assign(car,{gear:'P',state:'parked',locked:true,driver_door_open:false});
  r.tick();assert.equal(r.b.mode,'parked');
  car.locked=false;car.driver_door_open=true;r.tick();
  car.driver_door_open=false;r.tick();car.locked=true;r.tick();
  assert.equal(r.b.mode,'sentry');
  for(let i=0;i<8;i++)r.tick(200,[person()]);
  assert.equal(r.b.events.length,1);assert.equal(r.b.events[0].text,'Person entered view');
  car.locked=false;r.tick();assert.equal(r.b.mode,'parked');
  assert.deepEqual(r.calls,[]);
});

test('paired same-origin requests only. No raw command API or ability to arm by voice',async t=>{
  const {station,store,calls}=rig();
  const token='a'.repeat(48),server=makeStationServer({store,station,control:null,token});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(data,headers={},path='/api/station/companion')=>fetch(origin+path,{method:'POST',headers:{
    origin,authorization:'Bearer '+token,'content-type':'application/json',...headers},body:JSON.stringify(data)});
  const m={action:'mode',mode:'desk'};
  assert.equal((await post(m,{authorization:'invalid'})).status,401);
  assert.equal((await post(m,{origin:'http://elsewhere'})).status,403);
  assert.equal((await post(m)).status,200);
  assert.equal((await post({action:'start',clear:true})).status,409);
  assert.equal((await post({action:'call'})).status,200);
  assert.equal((await post({action:'YAW'})).status,409);
  assert.equal((await post({}, {},'/api/control/acquire')).status,403);
  assert.deepEqual(calls,[]);
});

test('a new signal redirects a pan after acknowledgement, without waiting for Park',()=>{
  const car=vehicle({indicator:'left',speed_kph:112});
  const r=rig({vehicle:car});r.arm();
  r.control.op.status='awaiting-ack';r.c.state='PANNING';car.indicator='right';
  r.tick();assert.deepEqual(r.calls,['enable',270]);
  r.control.op.status='accepted';r.tick();assert.deepEqual(r.calls,['enable',270,90]);
});

test('verified departure hands an active head from Park to a turn at speed',()=>{
  const car=vehicle({state:'parked',gear:'P',locked:false});
  const r=rig({vehicle:car});r.arm();
  Object.assign(car,{gear:'D',state:'moving',speed_kph:93,indicator:'left'});
  r.tick();assert.equal(r.b.mode,'driving');assert.deepEqual(r.calls,['enable',270]);
});

for(const link of ['not_set_up','no_dongle','unavailable']){
  test('cold standalone '+link+' keeps Desk and supervised views without declaring Park',()=>{
    const r=rig({vehicle:{link,fitted:link==='no_dongle',state:null}});
    assert.equal(r.b.mode,'desk');assert.equal(r.b.snapshot().standalone,true);
    assert.equal(r.station.mode.value,'under_way');assert.equal(r.station.mode.source,'default');
    for(let i=0;i<5;i++)r.tick(200,[person()]);
    assert.equal(r.b.state,'attentive');assert.deepEqual(r.calls,[]);
    const token=r.arm();
    r.b.request({action:'view',token,view:'right'});assert.equal(r.calls.at(-1),90);
    r.b.request({action:'stop'});r.mode('driving');r.tick();
    assert.equal(r.b.mode,'driving');
    r.mode('desk');r.tick();assert.equal(r.b.mode,'desk');
    assert.equal(r.station.mode.value,'under_way');
  });
}

test('active vehicle feed loss stops its turn, retains manual driving, allows deliberate Desk',()=>{
  const car=vehicle({indicator:'left',speed_kph:65,state:'moving'});
  const r=rig({vehicle:car});
  r.arm();assert.equal(r.calls.at(-1),270);
  Object.assign(car,{link:'no_dongle',state:null,speed_kph:null,gear:null,age_ms:null});
  r.tick();
  assert.equal(r.calls.at(-1),'stop');assert.equal(r.b.mode,'driving');
  assert.equal(r.b.snapshot().standalone,true);assert.equal(r.b.snapshot().active,false);
  r.tick(40000,[person()]);assert.deepEqual(r.calls,['enable',270,'stop']);
  const token=r.arm();r.b.request({action:'view',token,view:'rear'});
  assert.equal(r.calls.at(-1),180);
  r.mode('desk');r.tick();assert.equal(r.b.mode,'desk');assert.equal(r.b.session,null);
  Object.assign(car,vehicle({gear:'D',speed_kph:0}));r.tick();
  assert.equal(r.b.mode,'driving');assert.equal(r.b.session,null);
});

test('a missing paired adapter can return, ending desk gestures without granting new authority',()=>{
  const car={link:'connecting',state:null,fitted:true};
  const r=rig({vehicle:car});assert.equal(r.b.mode,'driving');
  car.link='no_dongle';r.tick();assert.equal(r.b.mode,'desk');
  r.arm();
  Object.assign(car,vehicle({indicator:'right'}));r.tick();
  assert.equal(r.b.mode,'driving');assert.equal(r.b.snapshot().active,false);
  assert.deepEqual(r.calls,['enable','stop']);
});

function room(){
  const r=rig(),token=r.arm();
  const step=(...positions)=>{
    r.b.request({action:'keep',token});
    r.tick(200,positions.map((bearing,i)=>{
      const dx=((bearing-r.c.yaw_deg+900)%360-180)/66;
      assert.ok(Math.abs(dx)<.47,'test person outside picture '+dx);
      return {...person(.46+dx),w:.08,h:i===0?.5:.28};
    }));
  };
  return {...r,step,token};
}

test('Desk centers the group without jumping to the largest person or a one-frame visitor',()=>{
  const {b,c,step,calls}=room();
  for(let i=0;i<9;i++)step(...(i%2?[-18,18]:[18,-18]));
  assert.deepEqual(calls,['enable']);
  assert.equal(b.snapshot().tracking.people,2);
  for(let i=0;i<=10;i++)step(-18+i,18+i);
  for(let i=0;i<10;i++)step(-8,28);
  assert.ok(Math.abs(c.yaw_deg-10)<=4);
  const before=calls.length;
  step(-8,28,-17);step(-8,28);step(-8,28);
  assert.equal(calls.length,before);
});

for(const sign of [1,-1])test('Desk follows through 180 and 0 in direction '+sign+' without chatter',()=>{
  const {b,c,step,calls}=room();
  for(let i=0;i<=190;i++){
    const bearing=sign*i*2;
    step(bearing);
    if(i>=4)assert.ok(Math.abs((bearing-c.yaw_deg+900)%360-180)<10);
  }
  for(let i=0;i<10;i++)step(sign*380);
  const before=calls.length;
  assert.ok(before>24&&before<=64,`expected fewer turns across a lap, got ${before}`);
  for(let i=0;i<30;i++)step(sign*380+(i%2?1:-1));
  assert.ok(calls.length<=before+1);
  assert.equal(b.snapshot().active,true);
});

test('Desk searches toward the last motion on fresh empty frames and cancels when a person returns',()=>{
  const {b,step,c,calls}=room();
  for(let i=0;i<=6;i++)step(-i*3);
  const before=calls.length;
  step();step();
  assert.equal(calls.length,before);
  step();
  assert.equal(b.snapshot().tracking.direction,'left');
  assert.ok(c.yaw_deg<310);
  for(let i=0;i<8;i++)step(-52);
  assert.equal(b.snapshot().tracking.state,'visible');
  assert.ok(Math.abs(308-c.yaw_deg)<=11);
});

test('No search on duplicate or weak frames, finite search on confirmed loss, no automatic restart',()=>{
  const {b,step,calls,tick}=room();
  for(let i=0;i<4;i++){tick(100,[{...person(),confidence:.61}]);b.tick();}
  assert.deepEqual(calls,['enable']);
  for(let i=0;i<5;i++)step(0);
  for(let i=0;i<50;i++)step();
  assert.deepEqual(calls,['enable',16,344,0]);
  assert.equal(b.snapshot().tracking.state,'waiting');
  b.request({action:'stop'});
  for(let i=0;i<10;i++)tick(200,[person()]);
  assert.equal(calls.at(-1),'stop');
  assert.equal(b.snapshot().tracking.people,1);
  assert.equal(b.snapshot().active,false);
});

test('An unacknowledged pan cannot be redirected. Reacquisition brakes an acknowledged search',()=>{
  const {b,step,calls,c,control}=room();
  for(let i=0;i<5;i++)step(0);
  for(let i=0;i<6;i++)step();
  assert.deepEqual(calls,['enable']);
  step();
  assert.equal(calls.at(-1),16);
  c.state='PANNING';c.yaw_deg=5;control.op.status='awaiting-ack';
  for(let i=0;i<3;i++)step(5);
  assert.deepEqual(calls,['enable',16]);
  control.op.status='accepted';step(5);
  assert.deepEqual(calls,['enable',16,5]);
  assert.equal(b.snapshot().tracking.state,'visible');
});

test('Stop, stale vision or lost supervision interrupts search without returning forward',()=>{
  for(const reason of ['stop','camera','supervision']){
    const {b,step,calls,store,tick}=room();
    for(let i=0;i<5;i++)step(0);
    for(let i=0;i<7;i++)step();
    assert.equal(b.snapshot().tracking.state,'searching');
    if(reason==='stop')b.request({action:'stop'});
    if(reason==='camera'){store.camera.inference_valid=false;b.tick();}
    if(reason==='supervision')tick(800);
    assert.deepEqual(calls,['enable',16,'stop']);
    assert.equal(b.snapshot().active,false);
  }
});

test('Only the private companion port retires old acknowledged yaw history',async()=>{
  const {companionPort}=await import('../host/companion-port.mjs');
  const r=rig(),port=companionPort(r.station,async()=>{});
  const {records}=port.control;
  for(const status of ['awaiting-ack','accepted','uncertain','failed'])records.set(status,{action:'YAW',status});
  records.set('stop',{action:'STOP',status:'completed'});
  for(let i=0;i<160;i++){
    records.set(i,{action:'YAW',status:i%2?'superseded':'completed'});
    port.tick();
    assert.ok(records.size<=32);
  }
  for(const id of ['awaiting-ack','accepted','uncertain','failed','stop',159])assert.ok(records.has(id));
});

test('Cold driver timeout is distinct from a Hall fault and never arms',()=>{
  const r=rig();
  r.c.state='HARD_FAULT';r.c.sensors_valid=false;r.c.faults=['driver'];
  r.motor.ok=false;
  r.motor.first_error={register:2,code:2,bytes:0,at_ms:13};
  r.tick();
  assert.match(r.b.snapshot().issue,/Driver did not answer at startup/);
  assert.throws(()=>r.b.request({action:'prepare'}),/startup/);
  r.motor.first_error.at_ms=6000;r.tick();
  assert.match(r.b.snapshot().issue,/Motor driver fault/);
  r.motor.overtemp=true;r.tick();assert.match(r.b.snapshot().issue,/overheated/);
  assert.deepEqual(r.calls,[]);
});

test('Stale Pi date cannot skew tablet event times or motor timeouts',async()=>{
  const {alignEventTimes}=await import('../public/copilot.mjs');
  const now=1797505440000;
  const report={generated_mono_ms:80000,events:[
    {wall_ms:now-200000000,mono_ms:12500},
    {wall_ms:15},{wall_ms:1,mono_ms:88000}
  ],sleep_watch:{sightings:[{wall_ms:9,mono_ms:55000}]}};
  alignEventTimes(report,now);
  assert.equal(report.events[0].wall_ms,now-67500);
  assert.equal(report.events[1].wall_ms,15);
  assert.equal(report.events[2].wall_ms,1);
  assert.equal(report.sleep_watch.sightings[0].wall_ms,now-25000);
  assert.equal(report.generated_mono_ms,80000);
});

test('an interrupted confirmation is invalid even before the next recovery page arrives',()=>{
  const r=rig();r.mode('desk');
  const old=r.b.request({action:'prepare'});
  Object.assign(r.c,{state:'HARD_FAULT',faults:['driver'],sensors_valid:false,reference_valid:false});
  Object.assign(r.motor,{ok:false,recovery:{phase:'waiting',samples:0,count:0}});
  r.tick();
  assert.match(r.b.snapshot().issue,/Waiting for motor driver/);
  r.motor.recovery={phase:'checking',samples:7,count:0};
  r.tick(3600);
  assert.match(r.b.snapshot().issue,/7\/10/);
  // Status and the fault page can be valid one poll before recovery telemetry.
  Object.assign(r.c,{state:'UNHOMED',faults:[],sensors_valid:true});
  r.motor.ok=true;
  r.tick(1700);
  assert.throws(()=>r.b.request({...old,action:'start',clear:true}),/Confirm clear space again/);
  assert.deepEqual(r.calls,[]);
  r.motor.recovery={phase:'restored',samples:10,count:1};
  r.tick();
  assert.match(r.b.snapshot().reason,/Driver reconnected/);
  r.arm();assert.deepEqual(r.calls,['enable']);
});

test('Desk holds a close stationary person through clipped box noise and brief misses',()=>{
  const {tick,arm,b,calls}=rig(),token=arm();
  for(let i=0;i<64;i++){
    const offset=[3.8,4.5,3.2,-4.4,-3.2,5.3,9.8,12,-10.3,-6,4.2,3.2][i%12];
    const w=.6;
    b.request({action:'keep',token});
    tick(200,i>=30&&i<35?[]:[{...person(.5+offset/66-w/2),w,h:1}]);
  }
  assert.deepEqual(calls,['enable']);
});
test('Desk waits for sustained displacement, then settles inside the frame',()=>{
  const {step,calls,c}=room();
  for(let i=0;i<30;i++)step([9,-3,5,-6,-9,0][i%6]);
  assert.deepEqual(calls,['enable']);
  for(let i=0;i<12;i++)step(18);
  assert.ok(c.yaw_deg>=10&&c.yaw_deg<=19);
  assert.equal(calls.length,2);
  for(let i=0;i<30;i++)step(c.yaw_deg+(i%2?6:-6));
  assert.equal(calls.length,2);
});

// This fixture supplies the receive time from the vehicle connection, separately
// from decoded gear and indicator values. Their verification status stays intact.
function linkedCar(){
  const car=vehicle({values_assumed:true,indicator:'right',gear:'R',reverse:true});
  const r=rig({vehicle:car});
  const link=r.station.car;
  link.focused=true;
  const pulse=(ms=200)=>{link.at=r.station.clock()+ms;r.tick(ms);};
  pulse();
  const request=(action,token)=>r.b.request({action,boot:r.c.boot,token});
  const prepare=()=>request('vehicle-prepare').token;
  const begin=()=>{
    const token=prepare();
    for(let i=0;i<15;i++)pulse();
    return request('vehicle-start',token).token;
  };
  return {...r,car,link,pulse,request,prepare,begin};
}
test('vehicle session waits for a supervised countdown, no steering from provisional data',()=>{
  const r=linkedCar();
  assert.equal(r.b.snapshot().vehicle_ready,true);
  const token=r.begin();
  for(let i=0;i<20;i++){r.pulse();r.request('keep',token);}
  assert.deepEqual(r.calls,['enable']);
  r.b.request({action:'view',token,bearing:17});r.pulse();
  assert.equal(r.calls.at(-1),17);
  r.pulse(800);assert.equal(r.calls.at(-1),'stop');
  r.pulse();assert.equal(r.b.snapshot().active,false);
});
test('vehicle and manual approvals cannot replace each other or skip the timer',()=>{
  for(const which of ['too soon','expired','manual','auto','reboot','alert','lost sample']){
    const r=linkedCar();
    const token=which==='manual'?r.b.request({action:'prepare'}).token:r.prepare();
    if(which==='reboot')r.c.boot=r.motor.boot='different';
    if(which==='alert')r.station.alert={};
    if(which==='lost sample')r.tick(1700);
    if(which==='too soon')r.pulse(2999);else r.pulse(which==='expired'?7100:3200);
    if(which==='alert')r.station.alert={};
    assert.throws(()=>which==='auto'?r.b.request({action:'start',token,clear:true}):r.request('vehicle-start',token));
    assert.deepEqual(r.calls,[],which);
  }
});
for(const [name,disrupt] of Object.entries({
  'unpaired':r=>r.car.fitted=false,'test adapter':r=>r.car.simulated=true,
  'asleep':r=>r.car.link='car_asleep','paused':r=>r.car.paused=true,
  'stale feed':r=>r.link.at-=2000,'testing':r=>r.car.busy='test',
  'missing driver':r=>r.motor.ok=false,'camera stalled':r=>r.store.camera.inference_valid=false,
  'fault':r=>r.c.faults=['reference'],'lamp test':r=>r.c.lamp_enabled=true,
  'passive station':r=>r.b.port=null,'simulation':r=>r.station.simulation=true
})){
  test('no vehicle startup with '+name,()=>{
    const r=linkedCar();disrupt(r);
    assert.equal(r.b.snapshot().vehicle_ready,false);
    assert.throws(r.prepare);
    assert.deepEqual(r.calls,[]);
  });
}
test('loss of the car link revokes automatic motion and drops the previous target',()=>{
  const r=linkedCar(),token=r.begin();r.pulse();
  r.b.request({action:'view',token,bearing:17});r.car.link='no_dongle';r.tick();
  assert.deepEqual(r.calls,['enable',17,'stop']);
  r.car.link='ok';r.pulse();assert.throws(()=>r.request('keep',token));
  assert.equal(r.b.snapshot().active,false);assert.equal(r.b.roadView,null);
});

test('paired read-only car polling supports a supervised start and revokes on pause',async()=>{
  const r=rig();
  const calls=[];
  const bytes={'1ADEDD':[5],'60D107':[0,0],'40D582':[0,0,0,1,0,2]};
  const car=r.station.car=new CarLink({
    clock:r.station.clock,adaptive:true,saved:{address:'fixture'},bluetooth:{},
    dongle:{vehicleFeed:true,request:async(_addr,ecu,id)=>{
      calls.push(ecu+id);
      return bytes[ecu+id]?Uint8Array.from(bytes[ecu+id]):null;
    }}
  });
  const poll=async()=>{await car.poll();r.tick(160);};
  assert.equal(r.b.snapshot().vehicle_ready,false);
  await poll();
  assert.equal(r.b.snapshot().vehicle_ready,true);
  const boot=r.c.boot;
  const prepared=r.b.request({action:'vehicle-prepare',boot});
  for(let i=0;i<21;i++)await poll();
  assert.equal(car.snapshot().values_assumed,true);
  assert.equal(car.snapshot().indicator,'right');
  assert.ok(calls.includes('1ADEDD'));
  const session=r.b.request({action:'vehicle-start',boot,token:prepared.token});
  for(let i=0;i<8;i++){
    await poll();r.b.request({action:'keep',token:session.token});
  }
  assert.deepEqual(r.calls,['enable']);
  car.pause(true);r.tick();
  assert.deepEqual(r.calls,['enable','stop']);
  assert.equal(r.b.snapshot().vehicle_ready,false);
});

test('a hard fault that the controller cannot clear is restarted once the waits pass, never while a session runs',()=>{
  const r=rig(),asked=[];r.mode('desk');
  r.b.port.restart=b=>asked.push(b);
  Object.assign(r.c,{state:'HARD_FAULT',faults:['timeout'],reference_valid:false});
  for(let i=0;i<60;i++)r.tick(500);
  assert.deepEqual(asked,[]);assert.equal(r.b.snapshot().recovery.state,'logging');
  // Off unless the station switches it on.
  Object.assign(r.c,{state:'READY',faults:[]});r.tick();r.station.autoRestart=true;
  Object.assign(r.c,{state:'HARD_FAULT',faults:['timeout'],reference_valid:false});
  r.tick(5000);assert.deepEqual(asked,[]);
  for(let i=0;i<22;i++)r.tick(500);
  assert.deepEqual(asked,[r.c.boot]);
  assert.equal(r.b.snapshot().active,false);
  assert.equal(r.b.snapshot().recovery.tries,1);
});

test('a silent line and an echo without a reply are told apart',()=>{
  const r=rig();r.mode('desk');
  Object.assign(r.c,{state:'HARD_FAULT',faults:['driver'],sensors_valid:false,reference_valid:false});
  Object.assign(r.motor,{ok:false,recovery:{phase:'waiting',samples:0,count:0},first_error:{code:2,register:2,bytes:0,echo:false,at_ms:1783}});
  r.tick();assert.equal(r.b.snapshot().issue,'Driver data line dead · retrying');
  Object.assign(r.motor.first_error,{code:3,bytes:4,echo:true});
  r.tick();assert.equal(r.b.snapshot().issue,'Motor driver not answering · retrying');
});
