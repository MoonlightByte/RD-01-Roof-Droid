import test from 'node:test';
import assert from 'node:assert/strict';
import {decode,VehicleFeed,reads} from '../host/vehicle-feed.mjs';
import {CarLink} from '../host/carlink.mjs';
import {parseReply} from '../host/bluez.mjs';
import {Driver} from '../public/driver.mjs';
import {coverage} from '../public/look-plan.mjs';
import {tireSet,traction,coldMorning,supply} from '../public/service-model.mjs';
import {watchCue} from '../public/copilot.mjs';

const bytes=s=>Buffer.from(s,'hex');
const pose={heading:0,rate:0,age:.1,referenced:true,valid:true};
const epoch=new Date(2026,11,22,8,0,0).getTime();
const sim={link:'ok',simulated:true,age_ms:0,gear:'D',speed_kph:40,indicator:'off'};
const observe=(d,t,v={},context={},cal={})=>d.observe({...sim,...v},t,epoch+t,{pose,...context},cal);

test('device profile rejects corrupt channels and preserves steering signs',()=>{
  for(const [k,g] of [[8,'P'],[7,'R'],[5,'D'],[6,'N'],[2,null]])assert.equal(decode('gear',Uint8Array.of(k)).gear,g);
  assert.deepEqual(decode('angle',bytes('fffffc18ffe203')),{steering_deg:-10,steering_rate:-30});
  assert.equal(decode('angle',bytes('fffffc18ffe202')),null);
  assert.equal(decode('torque',bytes('ff4000')).torque_nm,-1.5);
  assert.equal(decode('torque',bytes('ff4001')),null);
  assert.equal(decode('stalk',bytes('010000000003')).indicator,'left');
  assert.equal(decode('stalk',bytes('010100000003')),null);
  assert.equal(decode('reverse',bytes('0001')).reverse,true);
  assert.equal(decode('tire1',bytes('00000000019c187f0000')),null);
  assert.equal(decode('speed',bytes('ffff')),null);
  assert.throws(()=>parseReply(['630F1100A62DB570000','630F122000000000003'],'DB57','30'));
  assert.throws(()=>parseReply(['630F10462DEDD07'],'DEDD','1A'));
});

test('each reading ages separately and gear transition discards stale direction',()=>{
  const f=new VehicleFeed();
  f.put('gear',{gear:'D'},0,100);
  f.put('stalk',{indicator:'left'},150,200);
  f.put('speed',{speed_kph:6},200,300);
  f.put('torque',{torque_nm:3},250,300);
  f.put('gear',{gear:'R'},400,500);
  assert.deepEqual(f.snapshot(500).age,{gear:100});
  f.put('reverse',{reverse:true},600,700);
  assert.equal(f.snapshot(2101).reverse,undefined);
  f.put('gear',null,2200,2300);
  assert.notEqual(f.key(2300,false),'gear');
});

for(const cost of [260,360])test('serial polling pairs torque and rate and leaves room for slow reads at '+cost+' ms',()=>{
  const f=new VehicleFeed(),order=[],traces=[];
  let last=null;
  for(let i=0;i<480;i++){
    const t=i*cost,k=f.key(t,true);
    order.push(k);
    assert.ok(k==='volts'||Object.hasOwn(reads,k));
    if(k==='torque')last=t;
    if(k==='angle'&&last!==null){traces.push(t-last);last=null;}
    const d={gear:{gear:'D'},speed:{speed_kph:60},stalk:{indicator:i>30&&i<50?'left':'off'}};
    f.put(k,d[k]??{},t,t+cost);
    assert.ok(!k.startsWith('tire'));
  }
  for(const k of ['soc','air','range','supply','pressure','volts','doors','wheels'])assert.ok(order.includes(k),k);
  assert.ok(traces.length>=10&&Math.max(...traces)<=1500);
  console.log('adapter ms, matched pairs, worst gap ms',cost,traces.length,Math.max(...traces));
});
test('park inventory waits for zero speed and rejects unlocated wheel packets',()=>{
  for(const verified of [true,false]){
    const f=new VehicleFeed(),keys=[];
    for(let t=0;t<24000;t+=250){
      const k=f.key(t,true);keys.push(k);
      if(k==='positions')assert.ok(t>=2400);
      f.put(k,({gear:{gear:'P'},speed:{speed_kph:0},positions:{positions:verified}})[k]??{},t,t+200);
    }
    assert.equal(keys.filter(k=>k.startsWith('tire')).length,verified?4:0);
    assert.equal(keys.filter(k=>k==='pads').length,1);
  }
});
test('release during read discards late response, reconnect leaves authority provisional',async()=>{
  let resolve,time=1000,count=0;
  const dongle={vehicleFeed:true,request:()=>{count++;return new Promise(done=>resolve=done);}};
  const link=new CarLink({clock:()=>time,dongle,saved:{address:'fixed'}});
  const pending=link.poll();await link.poll();assert.equal(count,1);
  link.pause(true);resolve(bytes('07'));await pending;await link.poll();
  assert.equal(link.snapshot().link,'paused');assert.equal(link.snapshot().gear,null);
  link.pause(false);time+=1000;dongle.request=async()=>bytes('07');await link.poll();
  assert.equal(link.snapshot().gear,'R');assert.equal(link.snapshot().values_assumed,true);
  assert.equal(watchCue(link.snapshot(),false),null);
  time+=3500;assert.equal(link.snapshot().gear,null);
});
test('a silent car backs off, a connection failure clears all measurements',async()=>{
  let t=0;
  const link=new CarLink({clock:()=>t,dongle:{vehicleFeed:true,request:async()=>null},saved:{address:'fixed'}});
  for(let i=0;i<4;i++){await link.poll();t+=320;}
  assert.equal(link.snapshot().link,'car_asleep');
  t+=3000;link.dongle.request=async()=>bytes('05');await link.poll();
  assert.equal(link.snapshot().gear,'D');
  t+=300;link.dongle.request=async()=>{throw Error('disconnect');};await link.poll();
  assert.equal(link.snapshot().link,'no_dongle');assert.equal(link.snapshot().gear,null);
});

test('a torque rise without another cue never requests a bearing or scores itself',()=>{
  const d=new Driver();
  const result=observe(d,0,{torque_nm:4,steering_rate:60,steering_deg:30});
  assert.equal(result.decision.target,undefined);
  assert.equal(result.expect,null);
  assert.equal(d.style(40).attempts,0);
  assert.equal(result.reaction.direction,'focus');
});
test('earlier effort predicts a matching rotation once and records misses separately',()=>{
  const d=new Driver();
  for(const [start,rate] of [[0,16],[2000,-16]]){
    const v={indicator:'left',torque_nm:3,steering_deg:0,steering_rate:16};
    assert.equal(observe(d,start,v).expect,'left');
    observe(d,start+300,{...v,steering_rate:rate});
    observe(d,start+900,v);
    observe(d,start+1200);
  }
  assert.equal(d.style(40).attempts,2);assert.equal(d.style(40).hits,1);
  observe(d,5000,{indicator:'right',torque_nm:4});
  observe(d,6600,{indicator:'right',steering_rate:-45,steering_deg:-10});
  assert.equal(d.style(40).attempts,2);
});
test('pilot adapts separately to city and road and pause prevents writes',()=>{
  const d=new Driver();
  for(let t=0;t<12;t++)observe(d,t*250,{torque_nm:1.3,steering_deg:2,steering_rate:3});
  assert.equal(d.style(40).torqueGate,1.3);assert.equal(d.style(60).torqueGate,2);
  const snap=JSON.stringify(d.memory),paused=new Driver(JSON.parse(snap),false);
  for(let i=0;i<300;i++)observe(paused,i*200,{torque_nm:2});
  assert.equal(JSON.stringify(paused.memory),snap);
  for(let i=30;i<400;i++)observe(d,i*200,{torque_nm:3});
  assert.equal(d.memory.style.length,120);
  assert.equal(d.style(40).torqueGate,3);
});
test('duplicate packets and aged signals never train a pilot',()=>{
  const d=new Driver();
  const v={...sim,simulated:false,age:{speed:200,gear:100,torque:0},sample_ms:{torque:50},torque_nm:3};
  for(let t=100;t<=1000;t+=100)d.observe(v,t,epoch+t,{pose});
  assert.equal(d.style(40).n,1);
  assert.equal(observe(d,1200,{age_ms:1501,gear:'R'}).decision.target,undefined);
});
test('bracketed lead only, lane taps remain distinct from confirmed turns',()=>{
  const d=new Driver(),v={indicator:'right',speed_kph:0,tap:false};
  assert.equal(observe(d,0,v).decision.target,90);
  observe(d,600,{...v,steering_deg:0});observe(d,1000,{...v,steering_deg:-15});
  assert.equal(d.memory.windows[0].seconds,.8);assert.equal(d.memory.windows[0].key,'stopped');
  observe(d,1100);
  const tap={indicator:'left',speed_kph:72,tap:true};
  assert.equal(observe(d,1300,tap).decision.target,-17);observe(d,1600,tap);observe(d,1900);
  assert.equal(d.memory.windows[1].key,'lane');
  observe(d,2100,{...v,steering_deg:0});observe(d,4000,{...v,steering_deg:-30});
  assert.equal(d.memory.windows.length,2);
});
test('fresh reverse is attempted anywhere and stale sensor or missing reference cancels it',()=>{
  const d=new Driver(),r={gear:'R',indicator:'left'};
  assert.equal(observe(d,0,r).decision.action,'REAR');
  assert.equal(observe(d,500,r,{pose:{...pose,age:.36}}).decision.target,undefined);
  assert.equal(observe(d,800,r,{fault:true}).decision.target,undefined);
  assert.equal(observe(d,900,r,{override:true}).decision.target,undefined);
  assert.equal(observe(d,1000,r,{pose:{...pose,referenced:false}}).decision.target,undefined);
  assert.equal(observe(d,1200,{...r,reverse:false}).decision.target,undefined);
  const car={link:'ok',gear:'R',age:{gear:5},simulated:false};
  assert.equal(d.observe(car,1800,epoch+1800,{pose}).decision.target,undefined);
  car.reverse=true;car.age.reverse=10;
  assert.equal(d.observe(car,2000,epoch+2000,{pose}).decision.target,180);
  assert.equal(observe(d,2100,{link:'no_dongle'}).decision.action,'HOLD');
});
test('preposition requires five separate nose-in confirmations, repeated days and a departure request',()=>{
  let d=new Driver();
  const p={gear:'P',speed_kph:0},ctx={here:'home'};
  for(let i=0;i<5;i++){
    const t=86400000*i;
    d=new Driver(d.memory);
    observe(d,t,p,ctx);d.face('home',true);
    assert.equal(observe(d,t+500,p,{...ctx,departure:true}).decision.target,undefined);
    observe(d,t+1500,{gear:'R',speed_kph:0},ctx);
    assert.equal(d.orientation('home'),null);
  }
  d=new Driver(d.memory);
  const t=5*86400000;
  observe(d,t,p,ctx);d.face('home',true);
  assert.equal(observe(d,t+300,p,ctx).decision.target,undefined);
  assert.equal(observe(d,t+600,p,{...ctx,departure:true}).decision.action,'PREPOSITION');
  assert.equal(observe(d,t+800,p,{here:'work',departure:true}).decision.target,undefined);
});
test('lens timing follows the ramp and requires a newer frame after settling',()=>{
  const a=coverage({target:180});
  assert.ok(a.inside>a.edge&&a.inside<9.4&&a.inside>9.2);
  assert.ok(coverage({target:180,hfov:84}).inside<a.inside);
  const d=new Driver(),v={gear:'R'},ctx={pose:{...pose,heading:180},frameAge:50};
  observe(d,0,v);
  assert.equal(observe(d,100,v,ctx).observed,null);
  assert.equal(observe(d,400,v,ctx).observed,.4);
  assert.equal(observe(d,600,v,{...ctx,fault:true}).observed,null);
});
test('route bands need comparable cold starts, days and direction',()=>{
  const trips=[0,1,2].map(i=>({from:'home',to:'work',band:'morning',day:i,used:13+i,air:14,charge:90}));
  const d=new Driver({trips});
  assert.deepEqual(d.route('home','work','morning',90,11),{low:75,high:77,count:3});
  assert.equal(d.route('work','home','morning',90,11),null);
  assert.equal(d.route('home','work','morning',90,34),null);
  assert.equal(d.route('home','work','morning',40,13),null);
});
test('parked warm and cold tire tests preserve unknown positions, forecast, and abnormal drops',()=>{
  const targets={FL:34,FR:34,RL:34,RR:34},tires={};
  let now=86400*5;
  for(const c of Object.keys(targets))tires[c]=[0,1,2,3].map(i=>({at:now-86400*(3-i),corner:c,
    sensor:c,positionVerified:true,usable:true,cold:true,c:20,psi:35-(c==='FL'?.5*i:0)}));
  assert.equal(tireSet(tires,targets,now).tires[0].state,'DECLINING COLD TREND');
  assert.equal(coldMorning(tires.FR.at(-1),{target:34,nextC:0,now}).state,'PREDICTED BELOW COLD TARGET');
  tires.RR[3].positionVerified=false;
  assert.equal(tireSet(tires,targets,now).state,'INCOMPLETE');
  const d=new Driver();
  for(const [i,bar] of [2.5,2.35,2.2].entries()){
    const v={positions:true};
    for(const [j,c] of Object.keys(targets).entries())v['tire'+(j+1)]={verified:true,corner:c,sensor:c,bar,c:20};
    const r=observe(d,i*5000,v,{},{targets});
    if(i===2)assert.match(r.alerts[0],/Rapid/);
  }
});
test('traction and supply diagnostics require independently verified state and recent samples',()=>{
  const frames=[0,.2,.4].map(at=>({at,kph:[20,20,30,20],verified:true,straight:true,braking:false,quality:true,airAt:0,airC:2}));
  assert.equal(traction(frames,.4),'COLD + WHEEL SPEED MISMATCH');
  assert.equal(traction(frames,2),'UNKNOWN');
  const rows=frames.map(x=>({at:x.at,v:11,phase:'ready',valid:true}));
  assert.equal(supply(rows,.4,{minimum:12,phase:'ready'}),'SUSTAINED LOW SUPPLY');
  assert.equal(supply(rows,.4,{minimum:12,phase:'wake'}),'UNKNOWN');
});

test('debrief distinguishes inhibit, loss and feedback, with no location or hardware identifiers',()=>{
  const d=new Driver(),r={gear:'R',latitude:10,vin:'private',plate:'data',address:'private'};
  observe(d,0,r,{here:'private'});
  observe(d,200,r,{override:true});
  assert.equal(d.memory.events[0].reason,'Preview inhibited');
  assert.equal(d.memory.events[0].target,180);
  assert.equal(d.memory.events[0].observed,null);
  observe(d,500,r);
  observe(d,600,{link:'no_dongle'});
  assert.equal(d.memory.events[1].reason,'Link or session ended');
  assert.equal(JSON.stringify(d.memory).includes('private'),false);
  for(let i=1;i<=55;i++){
    observe(d,i*1000,r);observe(d,i*1000+500);
  }
  assert.equal(d.memory.events.length,48);
});
test('a complete local trip logs measured charge and voltage only once after settling in Park',()=>{
  const d=new Driver(),park={gear:'P',speed_kph:0,air_c:11,soc_pct:90,adapter_v:14.6};
  observe(d,0,park,{here:'home'});
  for(let t=1000;t<21000;t+=1000)observe(d,t,{air_c:11,adapter_v:t===12000?14.5:14.6,soc_pct:t<15000?90:86});
  for(let t=21000;t<=26000;t+=1000)observe(d,t,{...park,soc_pct:86},{here:'work'});
  assert.equal(d.memory.trips.length,1);
  const row=d.memory.trips[0];
  assert.deepEqual([row.from,row.to,row.low,row.used],['home','work',14.5,4]);
  assert.equal(d.summary.used,4);
  assert.equal(d.changeReport(),null);
  d.memory.trips.push({...row,used:5});
  assert.match(d.changeReport(),/1.0 percentage points more/);
});
test('three independent low readings are needed to flag changed adapter supply',()=>{
  const d=new Driver({trips:[1,2,3].map(day=>({day,low:14.6,band:'morning'}))});
  for(const t of [0,100,100])assert.deepEqual(observe(d,t,{adapter_v:13}).alerts,[]);
  assert.match(observe(d,300,{adapter_v:13}).alerts[0],/usual trip range/);
  assert.equal(observe(d,400).volts,null);
});
test('missing telemetry, contradictory reverse and invalid temperature cannot forge a visit',()=>{
  const d=new Driver(),ctx={here:'home'};
  observe(d,0,{gear:'P',speed_kph:0},ctx);d.face('home',true);
  observe(d,1200,{gear:'R',speed_kph:0,reverse:false},ctx);
  observe(d,1500,{gear:'D',speed_kph:0},ctx);
  assert.equal(d.memory.visits.length,0);
  assert.equal(decode('air',bytes('FFFF')),null);
  assert.equal(decode('air',bytes('7fff')),null);
});

test('recorded BDC lamp functions distinguish DRLs, low beams and the high beam flag',()=>{
  // Reduced to the two distinct lamp replies and three sensor samples from December 22.
  const daylight=bytes('0000000001000000000000000000000000000000');
  const low=bytes('0001000100000000000000000000000000000000');
  assert.equal(reads.lamps,'40D542');assert.equal(reads.ambient,'40D3BE');
  assert.deepEqual(decode('lamps',daylight),{low_beam:false,daytime_lights:true,high_beam:false,headlights_on:false,hazards:false,flashing:null});
  assert.deepEqual(decode('lamps',low),{low_beam:true,daytime_lights:false,high_beam:false,headlights_on:true,hazards:false,flashing:null});
  const synthetic=new Uint8Array(20);synthetic[5]=1;
  assert.equal(decode('lamps',synthetic).headlights_on,true);
  synthetic[5]=2;
  assert.equal(decode('lamps',synthetic),null);
  assert.equal(decode('lamps',low.slice(1)),null);
  assert.equal(decode('ambient',bytes('00FE00FE0017001700FF00000000')).ambient_lux,2300);
  assert.equal(decode('ambient',bytes('00FE00FE001C001C00FF00000000')).ambient_lux,2800);
  assert.equal(decode('ambient',bytes('001C00240000000000FF00000000')).ambient_lux,0);
  assert.equal(decode('ambient',bytes('001C00240000FFFF00FF00000000')),null);
});

test('ambient and lamp samples in Park do not renew vehicle authority',async()=>{
  let time=0;
  const received=[];
  const dongle={vehicleFeed:true,request:async(addr,mod,id)=>{
    received.push(mod+id);
    return ({'1ADEDD':bytes('08'),'60D107':bytes('0000'),'40D542':bytes('0001000100000000000000000000000000000000'),
      '40D3BE':bytes('001C00240000000000FF00000000')})[mod+id]??new Uint8Array();
  }};
  const link=new CarLink({clock:()=>time,dongle,saved:{address:'fixture'}});
  for(let i=0;i<80;i++,time+=300){
    const before=link.at;
    const count=received.length;
    await link.poll();
    if(count===received.length)continue;
    if([reads.lamps,reads.ambient].includes(received.at(-1))){
      assert.ok(time>=2400);
      assert.equal(link.at,before);
      if(received.at(-1)===reads.lamps)assert.equal(link.snapshot().headlights_on,true);
    }
  }
  assert.ok(received.includes(reads.ambient)&&received.includes(reads.lamps));
  link.feed.put('gear',{gear:'D'},time,time);
  assert.equal(link.feed.snapshot(time).headlights_on,undefined);
  const road=[];
  for(let i=0;i<60;i++)road.push(link.feed.key(time+i,false));
  assert.ok(!road.includes('ambient'));
});

for(const [code,gear] of [['05','D'],['07','R'],['06','N']]){
  test('lighting uses background slots in '+gear+' with no change of vehicle authority',async()=>{
    let time=0,key;
    const dongle={vehicleFeed:true,request:async(addr,mod,id)=>{
      key=mod+id;
      return ({'1ADEDD':bytes(code),'60D107':bytes('0078'),'40D542':bytes('0001000100000000000000000000000000000000'),
        '40D540':bytes('0001'),'40D582':bytes('000000000100')})[key]??new Uint8Array();
    }};
    const link=new CarLink({clock:()=>time,dongle,saved:{address:'fixture'}});
    const lamps=[];
    for(let i=0;i<160;i++,time+=250){
      const before=link.at;
      key=null;
      await link.poll();
      if(key===reads.lamps){
        lamps.push(time);
        assert.equal(link.at,before);
        assert.equal(link.snapshot().headlights_on,true);
      }
      assert.notEqual(key,reads.ambient);
    }
    assert.ok(lamps.length>=3);
    for(let j=1;j<lamps.length;j++)assert.ok(lamps[j]-lamps[j-1]>=8000);
    link.feed.put('gear',null,time,time);
    assert.equal(link.feed.snapshot(time).headlights_on,undefined);
  });
}
