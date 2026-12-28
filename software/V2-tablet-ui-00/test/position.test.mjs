import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encodeLine,decodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
import {readPhase} from '../host/phase-reader.mjs';
import {HeadPosition} from '../host/position.mjs';
import {coldHomeHint} from '../host/companion-port.mjs';

test('cold home selects the shorter arc only for a fresh recorded reference before any steps',()=>{
  const c={state:'UNHOMED',reference_valid:false,sensors_valid:true,hall_ready:true,hall_active:false,faults:[]};
  const p={fresh:true,storage_error:false,basis:'vehicle',source:'steps',anchor:'reference',step_count:0,hall_passes:0,yaw_deg:296};
  const idle={phase:'idle',count:0};
  const hint=(ctl={},pos={},fw=7,phase=idle)=>coldHomeHint({...c,...ctl},{...p,...pos},fw,phase);
  for(let angle=1;angle<360;angle++)assert.equal(hint({},{yaw_deg:angle}),Math.sign(angle-180));
  for(const fw of [4,5,6,8,null])assert.equal(hint({},{},fw),0);
  for(const bad of [{step_count:1},{storage_error:true},{fresh:false},{anchor:'startup'},
    {anchor:'hall'},{source:'last'},{basis:'relative'},{yaw_deg:0},{yaw_deg:NaN},{yaw_deg:360},{hall_passes:1}])
    assert.equal(hint({},bad),0);
  for(const bad of [{state:'HALTED'},{faults:['driver']},{reference_warning:true},{hall_active:true},
    {sensors_valid:false},{reference_valid:true},{hall_ready:false}])assert.equal(hint(bad),0);
  assert.equal(hint({},{},7,{phase:'restored',count:1}),0);
});

function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'rd01-position-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'head-position.json');
  let now=1000;
  const load=()=>new HeadPosition(file,()=>now);
  const c={boot:'abcd0001',uptime_ms:0,reference_valid:false,sensors_valid:true,faults:[]};
  function step(p,raw,total,yaw=null){
    c.uptime_ms+=1000;now+=1000;c.reference_valid=yaw!==null;c.yaw_deg=yaw;
    return p.update({boot:c.boot,time:c.uptime_ms,raw,total,yaw:yaw===null?null:yaw*1000},c);
  }
  return {file,load,c,step};
}
test('signed 20-tooth phase, wrap and restart without a reference',t=>{
  const {load,c,step}=setup(t);
  let p=load();
  assert.equal(p.report(c),null);
  assert.ok(step(p,2422,12102));
  assert.equal(p.report(c).angle_deg,90.074);
  assert.equal(p.report(c).yaw_deg,null);
  assert.ok(step(p,0,14524));assert.equal(p.report(c).angle_deg,0);
  assert.ok(step(p,7260,16944));assert.equal(p.report(c).angle_deg,270);
  p=load();assert.equal(p.report(c).source,'last');
  assert.ok(step(p,7260,16944));assert.equal(p.report(c).angle_deg,270);
  c.boot='abcd0002';c.uptime_ms=0;
  assert.ok(step(p,2420,2420));assert.equal(p.report(c).angle_deg,0);
  assert.equal(p.report(c).basis,'relative');
  assert.equal(p.report(null).fresh,false);
});
test('an actual reference anchors the estimate across reboots without granting control',t=>{
  const {load,c,step}=setup(t);let p=load();
  assert.ok(step(p,0,0,270));assert.equal(p.report(c).source,'reference');
  p=load();c.boot='abcd0003';c.uptime_ms=0;
  assert.ok(step(p,2420,2420));assert.equal(p.report(c).yaw_deg,0);
  assert.equal(p.report(c).source,'steps');assert.equal(c.reference_valid,false);
  assert.equal(step(p,5000,2421),false);
  assert.equal(step(p,2420,2400),false);
  assert.equal(step(p,2420,2421),false);
  assert.equal(step(p,9680,5000),false);
  assert.equal(p.report(c).yaw_deg,0);
  assert.ok(step(p,2420,2420,135));assert.equal(p.report(c).yaw_deg,135);
});
test('a corrupt checkpoint or unavailable driver never creates a vehicle reference',t=>{
  const {file,load,c,step}=setup(t);writeFileSync(file,'{"schema":1');
  const p=load();assert.equal(p.report(c),null);
  c.sensors_valid=false;step(p,0,0,90);
  assert.equal(p.report(c).yaw_deg,null);
});
test('only Q and READ 3 are emitted, and delayed, corrupt, unsolicited and duplicate replies are rejected',()=>{
  let now=1000;
  const sent=[],seen=[];
  const decoder=readPhase({send:l=>sent.push(decodeLine(l.trim())),receive:s=>seen.push(s),now:()=>now});
  const push=f=>decoder.push(Buffer.from(encodeLine(['RV2',...f])));
  const boot='abcde123',tick=()=>push(['T',boot,now,0,0,-1,0,0,1,2600,1,1,506,0,0,0]);
  tick();assert.equal(sent[0][1],'Q');
  push(['R',boot,'1234567812345678',now]);assert.equal(sent.length,1);
  push(['R',boot,sent[0][2],now]);
  assert.deepEqual(sent[1],['RV2','K',boot,'507','1300','READ','3','0','0','0','0','0']);
  const reply=seq=>push(['S',boot,seq,1,3,0,1,0,1,2422,12102,0,-1]);
  reply(506);decoder.push(Buffer.from('RV2|S|bad|0000\n'));assert.equal(seen.length,0);
  reply(507);reply(507);assert.equal(seen.length,1);
  assert.deepEqual(seen[0],{boot,time:1000,raw:2422,total:12102,yaw:null});
  now+=1000;tick();push(['R',boot,sent[2][2],now]);now+=400;reply(508);
  assert.equal(seen.length,1);assert.deepEqual(sent.map(f=>f[1]),['Q','K','Q','K']);
});

test('commissioning assigns one zero then follows signed motion over both kinds of restart',t=>{
  const {file,c,step}=setup(t);
  c.sensors_valid=false; // motor driver is off
  const load=()=>new HeadPosition(file,undefined,true);
  let p=load();
  assert.ok(step(p,100,100));
  assert.equal(p.report(c).yaw_deg,0);
  assert.equal(p.report(c).anchor,'startup');
  assert.ok(step(p,2520,2520));assert.ok(step(p,2520,2520));
  p=load();assert.equal(p.report(c).fresh,false);
  assert.ok(step(p,2520,2520));assert.equal(p.report(c).yaw_deg,90);
  c.boot='abcd0002';c.uptime_ms=0;
  assert.ok(step(p,7260,2420));assert.equal(p.report(c).yaw_deg,0);
  assert.equal(c.reference_valid,false);
  assert.equal(p.report(c).source,'steps');
});
test('every complete pass updates zero and carries travel beyond the centre, stale passes do not',t=>{
  const {file,c}=setup(t);
  const load=()=>new HeadPosition(file,undefined,true);
  let p=load();
  function sample(raw,total,centre,passes){
    return p.update({boot:c.boot,time:++c.uptime_ms,raw,total,centre,passes},c);
  }
  assert.ok(sample(0,0,-1,0));
  assert.ok(sample(2500,2500,80,1));assert.equal(p.report(c).yaw_deg,90);
  p=load();
  assert.ok(sample(2580,2580,80,1));assert.equal(p.record.position,2500);
  assert.ok(sample(0,5160,100,2));assert.equal(p.record.position,9580);
  assert.equal(sample(0,5160,80,1),false);
  assert.equal(sample(0,5160,-1,3),false);
  assert.equal(sample(0,5160,9680,3),false);
  c.boot='12340000';p=load();
  assert.ok(sample(0,0,-1,0));assert.equal(p.record.position,9580);
  assert.equal(p.report(c).anchor,'hall');assert.equal(p.report(c).hall_passes,0);
});
test('commissioning refuses to overwrite damaged or incompatible history',t=>{
  const {file,c,step}=setup(t);
  for(const data of ['{"schema":1','{}','null']){
    writeFileSync(file,data);
    const p=new HeadPosition(file,undefined,true);
    assert.equal(step(p,0,0),false);assert.equal(p.report(c).storage_error,true);
    assert.equal(p.report(c).yaw_deg,null);
  }
});
test('monitor only reads page 10, falls back on legacy refusal, retries 10 after reboot',()=>{
  let now=1000,boot='aa001100';
  const sent=[],seen=[];
  const d=readPhase({commissioning:true,send:l=>sent.push(decodeLine(l.trim())),receive:s=>seen.push(s),now:()=>now});
  const push=f=>d.push(Buffer.from(encodeLine(['RV2',...f])));
  function poll(){
    now+=1000;
    push(['T',boot,now,0,0,-1,0,0,1,2600,1,1,9,0,0,0]);
    assert.equal(sent.at(-1)[1],'Q');
    push(['R',boot,sent.at(-1)[2],now]);
    assert.equal(sent.at(-1)[5],'READ');
    return sent.at(-1)[3];
  }
  push(['S',boot,poll(),1,10,140,140,110,1,-1,0,0,2]);
  assert.deepEqual(seen[0],{boot,time:now,raw:140,total:140,centre:110,passes:1,yaw:null});
  push(['S',boot,poll(),0,0,0,0,0,0,0,0,0,0]);
  push(['S',boot,poll(),1,3,0,1,0,1,160,160,0,-1]);
  assert.equal(seen[1].raw,160);
  boot='aa001101';poll();
  assert.deepEqual(sent.filter(s=>s[1]==='K').map(s=>s[6]),['10','10','3','10']);
});

test('commissioning checkpoints actual referenced yaw and resumes Hall tracking after reference loss',t=>{
  const {file,c}=setup(t);
  const load=()=>new HeadPosition(file,()=>c.uptime_ms,true);
  let position=load();
  const sent=[],seen=[];
  const d=readPhase({commissioning:true,send:l=>sent.push(decodeLine(l.trim())),
    receive:s=>seen.push(s),now:()=>c.uptime_ms});
  const push=fields=>d.push(Buffer.from(encodeLine(['RV2',...fields])));
  function sample(yaw,page,...fields){
    c.uptime_ms+=1000;c.reference_valid=yaw!==null;c.yaw_deg=yaw;
    push(['T',c.boot,c.uptime_ms,yaw===null?0:3,0,yaw===null?-1:yaw*1000,+c.reference_valid,0,1,2600,1,1,9,0,0,1]);
    assert.equal(sent.at(-1)[1],'Q');
    push(['R',c.boot,sent.at(-1)[2],c.uptime_ms]);
    assert.deepEqual(sent.at(-1).slice(5,7),['READ',String(page)]);
    push(['S',c.boot,sent.at(-1)[3],1,page,...fields]);
    assert.equal(seen.length,1);
    assert.equal(position.update(seen.shift(),c),true);
  }
  sample(null,10,0,0,-1,0,-1,0,0,2);
  sample(90,3,0,1,0,1,100,100,1,90000);
  assert.equal(position.record.anchor,'reference');
  assert.equal(position.record.position,2420);
  position=load();c.boot='abcd0002';c.uptime_ms=0;
  sample(null,10,0,0,-1,0,-1,0,0,2);
  assert.equal(position.report(c).yaw_deg,90);
  assert.equal(position.report(c).source,'steps');
  assert.equal(c.reference_valid,false);
  sample(0,3,1,1,0,1,200,200,1,0);
  sample(null,10,300,300,300,1,-1,0,0,3);
  assert.equal(position.report(c).anchor,'hall');
  assert.equal(position.report(c).yaw_deg,0);
});

test('idle commissioned monitor refreshes same-boot driver settings without a motor request',()=>{
  let now=1000,boot='abcde121';
  const sent=[],seen=[];
  const decoder=readPhase({commissioning:true,send:l=>sent.push(decodeLine(l.trim())),receive:r=>seen.push(r),now:()=>now});
  const push=f=>decoder.push(Buffer.from(encodeLine(['RV2',...f])));
  function phase(state=1){
    push(['T',boot,now,state,0,-1,0,1,1,2200,1,1,12,0,0,1]);
    push(['R',boot,sent.at(-1)[2],now]);
    push(['S',boot,sent.at(-1)[3],1,10,0,0,-1,0,-1,0,0,3]);
  }
  phase();
  assert.equal(sent.at(-1)[6],'2');
  push(['S',boot,sent.at(-1)[3],1,2,0,110,500,300,8,1,15,9]);
  assert.equal(sent.at(-1)[6],'7');
  const seq=sent.at(-1)[3];
  const stat=id=>push(['S',id,seq,1,7,3221815296,0,1,0,0,1,1,12]);
  stat('bad00000');assert.equal(seen.length,1);
  stat(boot);stat(boot);
  assert.equal(seen.length,2);
  assert.deepEqual(seen[1].driver,{boot,run_ma:500,hold_ma:300,live:false,at_ms:1000,raw:3221815296,ok:true,
    warnings:0,otpw:false,overtemp:false,communication_fault:false,sg:null});
  now+=1000;phase();assert.equal(sent.at(-1)[6],'10');
  now+=5000;phase();assert.equal(sent.at(-1)[6],'2');
  push(['S',boot,sent.at(-1)[3],1,2,0,110,900,300,8,1,15,9]);
  assert.equal(sent.at(-1)[6],'2');
  now+=6000;phase(0);assert.equal(sent.at(-1)[6],'10');
  assert.ok(sent.every(l=>l[1]==='Q'||(l[1]==='K'&&l[5]==='READ'&&['10','2','7'].includes(l[6]))));
});
