import test from 'node:test';
import assert from 'node:assert/strict';
import {Companion} from '../host/companion.mjs';
import {companionPort} from '../host/companion-port.mjs';
import {CarLink} from '../host/carlink.mjs';
import {Station} from '../host/station.mjs';
import {caps,gestures,LightProfile,moods} from '../host/amber.mjs';
import {encodeLine,decodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';

// Repeatable dice.
function dice(seed=7){
  return ()=>{seed=seed+0x6d2b79f5|0;let t=Math.imul(seed^seed>>>15,1|seed);
    t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/2**32;};
}

// The host's 50 ms loop against a model of the release 6 lamp rules: one
// token at a time, 450 ms without a refresh, 2.6 s in total, 25 percent.
function bench({lux=null,evidence=15,permission=1,version=1,simulation=false,seed=7,uptime=100,wake=false}={}){
  let now=100,controller=null,boot='11110000',state=1,ticks=0;
  const pico={level:0,token:0,until:0,limit:0};
  const wire=[],lamps=[],motion=[],refused=[],holds=[];
  let yaw=0;
  const store={snapshot:()=>({controller:controller&&{...controller,age_ms:now-controller.at},camera:{status:'observing'}}),
    camera:{source:'desk',sequence:0,inference_valid:true,detections:[]},
    ingestController:c=>{controller={...c,at:now};return true;}};
  const hook={drop:null,creep:0};
  const station={setMode(value){this.mode={source:'pilot',value,set_mono_ms:now};},
    clock:()=>{const t=now;now+=hook.creep;return t;},store,simulation,log(){},
    mode:{source:'default',value:'under_way'}};
  const port=companionPort(station,async line=>{wire.push(decodeLine(line.trim()));});
  const feed=fields=>port.reader.push(Buffer.from(encodeLine(fields)));
  const pages={
    0:[0,1,1,1,0,0,evidence,0],2:[0,110,500,300,8,1,15,9],3:[0,0,0,0,0,0,0,0],
    7:[0,0,1,0,0,0,0,0],12:[9,1,18,12,19360,365000,15,9],
    13:[0,0,0,0,0,permission,0,5],14:[2,1,300,0,0,0,0,0],15:[0,0,0,0,0,0,0,0],
    16:[version,250,450,2600,0,0,0,0]
  };
  const brain=new Companion(station,{port,random:()=>.8,lights:dice(seed)});
  const dark=()=>{pico.level=pico.token=0;};
  function step(ms=50){
    now+=ms;uptime+=ms;
    if(lux!==null)station.cabinLight={lux,at:now};
    if(pico.level&&(now>=pico.until||now>=pico.limit))dark();
    if(ticks++%2===0||ms>50){
      store.camera.published_mono_ms=now;store.camera.sequence++;
      const referenced=state===3||state===4;
      feed(['RV2','T',boot,uptime,state,0,referenced?yaw*1000:-1,Number(referenced),0,1,
        2300,1,1,0,Number(pico.level>0||wake),0,1]);
    }
    brain.tick();port.tick();
    for(const msg of wire.splice(0)){
      if(msg[1]==='Q')feed(['RV2','R',boot,msg[2],uptime]);
      else if(msg[1]==='C'){
        motion.push(msg[5]);
        if(['ENABLE','STOP','DISABLE'].includes(msg[5]))dark();
        if(msg[5]==='ENABLE')state=3;
        if(msg[5]==='YAW')state=4;
        if(msg[5]==='STOP')state=7;
        feed(['RV2','A',boot,msg[3],1,state,0,uptime]);
      }
      else if(msg[5]==='READ'){
        if(!hook.drop?.(Number(msg[6]),now))feed(['RV2','S',boot,msg[3],pages[msg[6]]?1:0,msg[6],...(pages[msg[6]]??Array(8).fill(0))]);
      }
      else if(msg[5]==='HOLD'){
        holds.push(now);feed(['RV2','S',boot,msg[3],0,0,0,0,0,0,0,0,0,0]);
      }
      else{
        assert.equal(msg[5],'AMBER');wake=false;
        const level=Number(msg[6]),token=Number(msg[7]);
        assert.ok(Number.isInteger(level)&&level>=0&&level<=250);
        if(!level&&!token)dark();
        else if(level&&token===pico.token){
          if(!token){pico.token=Number(msg[3]);pico.limit=now+2600;}
          pico.level=level;pico.until=now+450;
        }else refused.push(now);
      }
    }
    lamps.push({now,level:pico.level,name:pico.level?brain.snapshot().amber:null});
  }
  const run=seconds=>{for(let i=0;i<seconds*20;i++)step();};
  const restart=()=>{boot='22220000';uptime=0;dark();};
  return {holds,aim:deg=>{yaw=deg;state=3;},run,step,brain,station,store,lamps,motion,refused,port,restart,pages,hook,clock:()=>now,
    since:t=>lamps.filter(x=>x.now>=t),light:value=>{lux=value;}};
}
const visitor=(b,h)=>{b.store.camera.detections=h?[{name:'person',x:.41,y:.08,w:.17,h,confidence:.97}]:[];};
const names=list=>new Set(list.map(x=>x.name).filter(Boolean));
const mean=list=>list.reduce((n,x)=>n+x.level,0)/list.length/10;
function longestDark(list){let best=0,run=0;for(const x of list){run=x.level?0:run+1;best=Math.max(best,run);}return best*50;}
function sentry(options={lux:420}){
  const b=bench(options);
  b.station.mode={source:'pilot',value:'parked',set_mono_ms:0};
  b.brain.select('sentry');b.run(12);
  assert.equal(b.brain.mode,'sentry');
  return b;
}

test('lights come on by themselves after power on and stay on',()=>{
  const b=bench();b.run(4);
  const first=b.lamps.find(x=>x.level);
  assert.ok(first&&first.now<4200,'lit within a few seconds of the first report');
  assert.equal(first.name,'startup');
  b.run(120);
  assert.ok(longestDark(b.since(first.now))<=50,'dark for '+longestDark(b.since(first.now)));
  assert.deepEqual(b.refused,[]);
  assert.deepEqual(b.motion,[]);
});

test('a Pico restart plays the power on sequence again, a host restart does not',()=>{
  const b=bench();b.run(20);b.restart();
  const t=b.clock();b.run(8);
  assert.ok(names(b.since(t)).has('startup'));
  const late=bench({uptime:200000});late.run(8);
  assert.ok(!names(late.lamps).has('startup')&&names(late.lamps).has('wake'));
});

test('life shows while the camera is still starting',()=>{
  const b=bench();b.store.camera.inference_valid=false;b.run(30);
  assert.equal(b.brain.snapshot().issue,'Waiting for fresh vision');
  assert.equal(b.brain.snapshot().lighting.mood,'booting');
  assert.ok(b.lamps.at(-1).level>0);
});

for(const [name,opts] of Object.entries({
  'motion only':{evidence:7,permission:0},'permission mismatch':{permission:0},
  'unknown record':{evidence:11},'old controller':{version:0},'simulation':{simulation:true}
}))test('no automatic light with '+name,()=>{
  const b=bench(opts);b.run(10);
  b.brain.request({action:'call'});b.run(3);
  assert.ok(b.lamps.every(x=>!x.level));
  assert.deepEqual(b.motion,[]);
  if(!opts.simulation)assert.throws(()=>b.port.amber(100));
  if(opts.evidence===7)assert.ok(b.port.qualified());
});

for(const [name,interrupt] of Object.entries({
  'late tick':b=>b.step(500),
  'driver warning':b=>{b.pages[7][1]=1;b.run(1);},
  'simulated vehicle input':b=>{b.station.car={snapshot:()=>({fitted:true,simulated:true,link:'ok',state:'under_way'})};b.step();},
  'operator stop':b=>{b.brain.request({action:'stop'});b.step();},
  'operator session':b=>{b.station.guard={};b.step();},
  'explicit sleep':b=>{b.brain.request({action:'sleep'});b.run(1);}
}))test('go dark on '+name,()=>{
  const b=bench();b.run(12);assert.ok(b.lamps.at(-1).level>0);
  const t=b.clock();interrupt(b);
  assert.ok(b.since(t).some(x=>!x.level));
  assert.deepEqual(b.motion,[]);
});

test('explicit sleep stays dark and wake brings it back',()=>{
  const b=bench();b.run(12);
  b.brain.request({action:'sleep'});b.run(1);
  const t=b.clock();b.run(60);
  assert.ok(b.since(t).every(x=>!x.level));
  b.brain.request({action:'wake'});b.run(.5);
  assert.equal(b.lamps.at(-1).name,'wake');
});

test('gestures stay in range, end low and never repeat back to back',()=>{
  const r=dice(3);
  for(const [name,make] of Object.entries(gestures))for(let i=0;i<200;i++){
    const points=make(r);
    assert.equal(points[0][0],0,name);
    for(let j=0;j<points.length;j++){
      assert.ok(points[j][1]>=0&&points[j][1]<=1.1,name+' '+points[j]);
      if(j)assert.ok(points[j][0]>points[j-1][0],name+' runs backwards');
    }
    assert.ok(points.at(-1)[0]>=400&&points.at(-1)[0]<=6000,name+' '+points.at(-1)[0]);
    assert.ok(points.at(-1)[1]<=.25,name);
  }
  for(const [mood,m] of Object.entries(moods)){
    for(const name of Object.keys(m.does))assert.ok(gestures[name],mood+' '+name);
  }
  const b=bench({lux:400});b.run(12);
  const t=b.clock();b.run(180);
  const seen=b.since(t).filter((x,i,l)=>x.name&&x.name!=='glow'&&x.name!==l[i-1]?.name).map(x=>x.name);
  assert.ok(seen.length>=30,'only '+seen.length+' gestures in three minutes');
  assert.ok(new Set(seen).size>=7);
  // Something that happens can repeat a gesture. A habit on its own never does.
  const habits=seen.filter(n=>moods.desk.does[n]);
  assert.ok(habits.every((n,i)=>n!==habits[i-1]));
});

test('driving is busier and brighter than Sentry, asleep is the lowest',()=>{
  const measure=(lux,setup)=>{
    const b=bench({lux});setup(b);b.run(15);
    const t=b.clock();b.run(240);
    assert.deepEqual(b.motion,[]);assert.deepEqual(b.refused,[]);
    assert.ok(longestDark(b.since(t))<=50);
    return mean(b.since(t));
  };
  const drive=b=>{b.station.mode={source:'pilot',value:'under_way',set_mono_ms:0};};
  const watch=b=>{b.station.mode={source:'pilot',value:'parked',set_mono_ms:0};b.brain.select('sentry');};
  for(const lux of [400,5]){
    const driving=measure(lux,drive),guarding=measure(lux,watch);
    assert.ok(driving>guarding*1.3,lux+' lx '+driving+' vs '+guarding);
    assert.ok(guarding<3);
  }
  const night=bench({lux:5});drive(night);night.run(120);
  assert.ok(night.lamps.every(x=>x.level<=40));
});

test('Desk falls asleep with a yawn and keeps a faint glow with a few dreams',()=>{
  const b=bench({lux:370});b.run(330);
  assert.equal(b.brain.state,'asleep');
  assert.ok(names(b.lamps).has('yawn'));
  const t=b.clock();b.run(240);
  const rest=b.since(t);
  assert.ok(names(rest).has('dream'));
  assert.ok(longestDark(rest)<=50&&mean(rest)<1.5);
});

test('voice, a person and views each get their answer at once',()=>{
  const b=bench({lux:400});b.run(12);
  b.brain.request({action:'call'});b.step();
  assert.equal(b.lamps.at(-1).name,'answer');
  b.run(4);visitor(b,.5);b.run(1);
  assert.ok(names(b.since(b.clock()-1000)).has('attention'));
  assert.equal(b.brain.snapshot().lighting.mood,'company');
  b.run(3);b.brain.emit('road','Camera view');b.step();
  assert.equal(b.lamps.at(-1).name,'view');
});

test('an event stamped after the tick began still shows',()=>{
  const b=bench({lux:420});b.run(12);b.hook.creep=1;
  let sent=0;const emit=b.brain.emit.bind(b.brain);
  b.brain.emit=(kind,...rest)=>{if(kind==='glance'||kind==='survey')sent++;return emit(kind,...rest);};
  const t=b.clock();b.run(100);
  assert.ok(sent>0);
  assert.ok(names(b.since(t)).has('glance')||names(b.since(t)).has('survey'));
});

test('Sentry jumps at a visitor, watches, bristles when they close in and settles after',()=>{
  const b=sentry();
  let t=b.clock();visitor(b,.3);b.run(.6);
  assert.ok(names(b.since(t)).has('startle'));
  assert.equal(Math.max(...b.since(t).map(x=>x.level)),250);
  b.run(8);assert.equal(b.brain.snapshot().lighting.mood,'watching');
  t=b.clock();visitor(b,.59);b.run(3);
  assert.ok(names(b.since(t)).has('alert'));
  t=b.clock();visitor(b,null);b.run(7);
  assert.ok(names(b.since(t)).has('relax'));
  assert.equal(b.brain.snapshot().lighting.mood,'sentry');
  assert.deepEqual(b.motion,[]);
});

test('a lost status reply does not black out the lamps or hide a visitor',()=>{
  for(const page of [0,2,12,13,16]){
    const b=sentry();let lost=0;
    b.hook.drop=p=>p===page&&!lost&&Boolean(++lost);
    const t=b.clock();b.run(3);visitor(b,.4);b.run(4);
    assert.equal(lost,1);
    assert.ok(longestDark(b.since(t))<=100,'page '+page+' dark '+longestDark(b.since(t)));
    assert.ok(names(b.since(t)).has('startle'),'page '+page);
    b.hook.drop=null;
  }
});

test('an arrival during a short outage is answered when the link returns',()=>{
  const b=sentry();
  b.hook.drop=()=>true;b.run(5);
  assert.equal(b.lamps.at(-1).level,0);
  visitor(b,.4);b.run(1);b.hook.drop=null;
  const t=b.clock();b.run(5);
  assert.ok(names(b.since(t)).has('startle'));
});

test('one reaction per alert, and none for an alert handled by an operator',()=>{
  const b=sentry();
  let t=b.clock();b.station.alert={id:'one'};b.step();
  assert.equal(b.lamps.at(-1).name,'alert');
  assert.equal(b.brain.snapshot().lighting.mood,'alert');
  b.run(4);b.station.guard={};b.run(.5);
  t=b.clock();b.station.alert={id:'two'};b.run(3);
  assert.ok(b.since(t).every(x=>!x.level));
  b.station.guard=null;t=b.clock();b.run(.5);
  assert.ok(!names(b.since(t)).has('alert'));
});

// Real CarLink and Station with a scripted bus. The car's data is provisional,
// as it is on the droid today.
const hex=s=>Uint8Array.from(s.match(/../g).map(x=>parseInt(x,16)));
async function linked(lux=420){
  const b=bench({lux});
  const car={gear:'08',speed:'0000',lamps:'0001000001000000000000000000000000000000',stalk:'000000000100',
    doors:'0000000000000003',silent:false,miss:new Set()};
  const dongle={vehicleFeed:true,close(){},async request(a,m,id){
    if(car.silent)return null;
    const key=m+id;
    if(car.miss.has(key))throw Object.assign(Error('miss'),{channelOnly:true});
    const value={'1ADEDD':car.gear,'60D107':car.speed,'40D542':car.lamps,'40D3BE':'001C00240017000000FF00000000',
      '56DCDD':car.doors,'40D582':car.stalk,'40D540':'0000'}[key];
    if(!value)throw Object.assign(Error('none'),{channelOnly:true});
    return hex(value);}};
  const link=new CarLink({clock:b.clock,bluetooth:{},dongle,saved:{address:'x',name:'t'},adaptive:true});
  const s=new Station({store:b.store,control:null,clock:b.clock,car:link});s.auto=false;
  b.station.car=link;
  Object.defineProperty(b.station,'mode',{get:()=>s.mode,set:v=>{s.mode=v;}});
  Object.defineProperty(b.station,'alert',{get:()=>s.alert});
  const go=async seconds=>{for(let i=0;i<seconds*20;i++){
    if(i%2===0){await link.poll();s.followCar(b.clock(),b.store.snapshot().controller);}b.step();}};
  return {b,car,link,go};
}

test('driven, parked, locked and asleep: the car alone moves RD01 into Sentry',async()=>{
  const {b,car,link,go}=await linked();
  car.gear='05';car.speed='0190';await go(30);
  assert.equal(b.brain.snapshot().lighting.mood,'driving');
  car.speed='0000';await go(5);
  assert.equal(b.brain.snapshot().lighting.mood,'waiting');
  let t=b.clock();car.gear='08';await go(4);
  assert.ok(names(b.since(t)).has('arrive'));
  assert.equal(b.brain.snapshot().lighting.mood,'parked');
  car.silent=true;await go(40);
  assert.equal(link.snapshot().link,'car_asleep');
  assert.equal(b.brain.mode,'sentry');
  assert.equal(b.brain.snapshot().lighting.profile,'day');
  t=b.clock();visitor(b,.5);await go(2);
  assert.ok(names(b.since(t)).has('startle'));
  visitor(b,null);await go(5);
  t=b.clock();car.silent=false;await go(40);
  assert.ok(names(b.since(t)).has('hello'));
  assert.equal(b.brain.mode,'driving');
  t=b.clock();car.gear='05';await go(4);
  assert.ok(names(b.since(t)).has('launch'));
  assert.deepEqual(b.motion,[]);
});

test('the host takes over from the light the Pico shows at power on',()=>{
  const b=bench({wake:true});b.run(6);
  assert.ok(b.lamps.some(x=>x.name==='startup'));
  assert.ok(longestDark(b.since(b.lamps.find(x=>x.level).now))<=50);
});

test('the motor hold is asked for only while driving with the head away from home',()=>{
  const count=(b,seconds,token)=>{
    const n=b.holds.length;
    for(let i=0;i<seconds*4;i++){b.brain.request({action:'keep',token});b.run(.25);}
    return b.holds.length-n;
  };
  const start=b=>{
    b.run(12);
    const pending=b.brain.request({action:'prepare'});
    const {token}=b.brain.request({action:'start',token:pending.token,clear:true});
    count(b,2,token);assert.ok(b.brain.session?.ready);
    return token;
  };
  const b=bench({lux:400});
  b.station.mode={source:'pilot',value:'under_way',set_mono_ms:0};b.brain.sawVehicle=true;
  const token=start(b);
  assert.equal(b.brain.mode,'driving');
  b.aim(0);assert.equal(count(b,2,token),0,'at home');
  b.brain.request({action:'view',token,view:'right'});
  b.aim(90);const held=count(b,4,token);
  assert.ok(held>=8&&held<=11,'asked '+held+' times in 4 s');
  b.brain.stop('test');b.run(2);const n=b.holds.length;b.run(3);
  assert.equal(b.holds.length,n,'motion off');
  const desk=bench({lux:400}),other=start(desk);
  assert.equal(desk.brain.mode,'desk');
  desk.aim(30);assert.equal(count(desk,3,other),0,'on the desk');
});

test('a mode picked on the tablet while the car sleeps is kept',async()=>{
  const {b,car,go}=await linked();
  car.silent=true;await go(40);
  assert.equal(b.brain.mode,'sentry');
  b.brain.select('driving');await go(20);
  assert.equal(b.brain.mode,'driving');
});

test('turn signals get a view cue, one missed headlight reading does not dim the day',async()=>{
  const {b,car,go}=await linked();
  car.gear='05';car.speed='0190';await go(30);
  let t=b.clock();car.stalk='000000010002';await go(4);
  assert.ok(names(b.since(t)).has('view'));
  car.miss.add('40D542');
  for(let i=0;i<30;i++){await go(1);assert.equal(b.brain.snapshot().lighting.cap_pct,25);}
  assert.deepEqual(b.motion,[]);
});

test('the glow never holds up the automatic start',async()=>{
  const {b,car,go}=await linked();
  car.gear='05';car.speed='0190';await go(20);
  let ready=0;
  for(let i=0;i<400;i++){await go(.05);if(b.brain.snapshot().vehicle_ready)ready++;}
  assert.equal(ready,400);
  const boot=b.store.snapshot().controller.boot;
  for(let i=0;i<40;i++){
    await go(.35);
    b.brain.request({action:'vehicle-prepare',boot});b.brain.prepared=null;
  }
  const {token}=b.brain.request({action:'vehicle-prepare',boot});
  await go(3.6);
  const t=b.clock(),session=b.brain.request({action:'vehicle-start',boot,token});
  await go(.4);
  assert.deepEqual(b.motion.filter(x=>x!=='HEARTBEAT'),['ENABLE']);
  assert.ok(b.since(t).slice(1).every(x=>!x.level),'the link is clear while ENABLE is answered');
  for(let i=0;i<8;i++){b.brain.request({action:'keep',token:session.token});await go(.3);}
  assert.ok(b.brain.session&&b.lamps.at(-1).level>0);
});

test('a lamp that something else lit still holds up a start',()=>{
  const b=bench();b.run(12);
  b.brain.amber.off(b.port);b.brain.amber.lastLit=-1e9;
  b.store.snapshot().controller;
  const x=b.brain.inputs();x.c.lamp_enabled=true;
  assert.equal(b.brain.lampBusy(x),true);
});

test('loss of supervision stops the head and the lamps recover',()=>{
  const b=bench({lux:400});b.run(12);
  const pending=b.brain.request({action:'prepare'});
  const {token}=b.brain.request({action:'start',token:pending.token,clear:true});
  for(let i=0;i<10;i++){b.run(.2);b.brain.request({action:'keep',token});}
  b.brain.request({action:'view',token,bearing:90});b.run(.2);
  assert.equal(b.brain.snapshot().amber,'view');
  assert.equal(b.motion.filter(x=>x==='YAW').length,1);
  b.run(1);
  assert.equal(b.motion.at(-1),'STOP');
  assert.equal(b.brain.session,null);
  b.run(5);assert.ok(b.lamps.at(-1).level>0);
});

test('a bright room, sudden darkness, boundary flicker, stale data and recovery',()=>{
  const profile=new LightProfile();
  const reading=(now,lux,at=now)=>profile.update(now,{at,lux}).profile;
  assert.equal(reading(0,121),'night');
  assert.equal(reading(2000,130),'night');
  assert.equal(reading(3000,130),'day');
  assert.equal(reading(3100,64),'day');
  assert.equal(reading(3200,31),'night');
  assert.equal(reading(3300,121),'night');
  assert.equal(reading(4700,119),'night');
  assert.equal(reading(6300,121),'night');
  assert.equal(reading(9300,121),'day');
  assert.equal(reading(9400,400,5000),'unknown');
  assert.equal(reading(9500,400,9600),'unknown');
  assert.equal(reading(9600,-1),'unknown');
  assert.equal(reading(9700,0),'night');
});

test('headlights dim the lamps through one missed reading, glare cannot lift the ceiling',()=>{
  const p=new LightProfile();
  const v={link:'ok',fitted:true,gear:'P',speed_kph:0,headlights_on:false,
    ambient_lux:2300,age:{lamps:200,gear:200,speed:300,ambient:1200}};
  const read=(now,lux=400)=>p.update(now,{at:now,lux},v).profile;
  read(0);assert.equal(read(3000),'day');
  v.headlights_on=true;assert.equal(read(3100),'headlights');
  v.age.lamps=6050;assert.equal(read(3300),'headlights');
  v.age.lamps=50;v.headlights_on=false;
  assert.equal(read(3400),'night');
  assert.equal(read(6400),'day');
  v.ambient_lux=0;assert.equal(read(6500),'night');
  assert.equal(read(6600,null),'night');
  v.ambient_lux=2800;read(7000,null);
  assert.equal(read(10000,null),'day');
  v.link='connecting';
  assert.equal(p.update(10100,null,v).profile,'unknown');
  assert.equal(caps.road.headlights,3);
});
