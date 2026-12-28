import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FaultRecovery,faultLog} from '../host/fault-recovery.mjs';

function rig(accepts=true){
  const r={t:0,sent:[],lines:[],c:{boot:'b0',age_ms:20,state:'UNHOMED',faults:[],temperature_c:25,uptime_ms:0},
    motor:{raw:0x80000000,startup:{},recovery:{phase:'idle'}}};
  r.f=new FaultRecovery({clock:()=>r.t,record:e=>r.lines.push(e),
    restart:b=>{r.sent.push([r.t,b]);if(accepts)r.c={...r.c,boot:'b'+r.sent.length};}});
  r.run=(ms,able)=>{for(const end=r.t+ms;r.t<end;){r.t+=500;r.f.update(r.c,{...r.motor,boot:r.c.boot},able);}};
  r.fault=(f='sensor')=>{r.c={...r.c,state:'HARD_FAULT',faults:[f]};};
  return r;
}
test('a lasting hard fault gets three restarts with growing waits, then stops',()=>{
  const r=rig();r.run(1000);r.fault();
  r.run(9000);assert.equal(r.sent.length,0);
  r.run(3000);assert.equal(r.sent.length,1);
  r.run(50000);assert.equal(r.sent.length,1);
  r.run(12000);assert.equal(r.sent.length,2);
  r.run(310000);assert.equal(r.sent.length,3);
  r.run(3600000);assert.equal(r.sent.length,3);
  assert.equal(r.f.snapshot().state,'stopped');
  assert.deepEqual(r.f.snapshot().from,['b0','b1','b2']);
});
test('a cleared fault stops the restarts, and ten healthy minutes give the tries back',()=>{
  const r=rig();r.run(1000);r.fault();r.run(12000);
  Object.assign(r.c,{state:'READY',faults:[]});
  r.run(300000);assert.equal(r.f.snapshot().tries,1);
  r.run(310000);assert.equal(r.f.snapshot().tries,0);
  assert.equal(r.sent.length,1);
  assert.equal(r.f.snapshot().state,'idle');
});
test('a silent driver is left to the controller, a locked one is restarted',()=>{
  const r=rig();r.run(1000);r.fault('driver');r.motor.recovery={phase:'waiting'};
  r.run(600000);assert.equal(r.sent.length,0);assert.equal(r.f.snapshot().state,'waiting');
  r.motor.recovery={phase:'locked'};r.run(12000);assert.equal(r.sent.length,1);
});
test('no restart into a short, for a reference fault or without a port',()=>{
  const r=rig();r.run(1000);r.fault('driver');r.motor.recovery={phase:'locked'};r.motor.raw=0x8;
  r.run(900000);assert.equal(r.sent.length,0);assert.equal(r.f.snapshot().state,'short');
  const q=rig();q.c={...q.c,state:'REFERENCE_FAULT',faults:['reference']};q.run(900000);assert.equal(q.sent.length,0);
  const p=rig();p.fault();p.run(900000,false);assert.equal(p.sent.length,0);
});
test('an overheated driver cools for five minutes first',()=>{
  const r=rig();r.run(1000);r.fault('driver');r.motor.recovery={phase:'locked'};r.motor.overtemp=true;
  r.run(295000);assert.equal(r.sent.length,0);
  r.c.temperature_c=44;r.run(60000);assert.equal(r.sent.length,0);
  r.c.temperature_c=35;r.run(1000);assert.equal(r.sent.length,1);
});
test('a controller that ignores the request is not reported as restarted',()=>{
  const r=rig(false);r.run(1000);r.fault();r.run(3600000);
  assert.equal(r.sent.length,3);assert.deepEqual(r.f.snapshot().from,[]);
  // A later power cycle is a fresh boot and gets fresh tries.
  r.c={...r.c,boot:'new'};r.run(1000);
  assert.deepEqual(r.f.snapshot().from,[]);assert.equal(r.f.snapshot().tries,0);
});
test('each fault and its end are recorded once, with the driver evidence',()=>{
  const r=rig();r.run(1000);r.fault('driver');
  r.motor.recovery={phase:'waiting'};r.motor.first_error={code:2,register:2,bytes:0};
  r.run(60000);
  assert.equal(r.lines.length,1);assert.equal(r.lines[0].driver.first_error.bytes,0);
  r.run(600000,false);assert.deepEqual(r.lines.slice(1).map(l=>l.event),['still','still']);
  assert.equal(r.lines[1].temperature_c,25);r.lines.splice(1);
  Object.assign(r.c,{state:'UNHOMED',faults:[]});r.run(5000);
  assert.deepEqual(r.lines.map(l=>l.event),['fault','recovered']);
});
test('the record file stays bounded and valid',()=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-'));
  try{
    const path=join(dir,'faults.jsonl'),log=faultLog(path,2000);
    for(let i=0;i<200;i++)log({i});
    const lines=readFileSync(path,'utf8').trim().split('\n').map(l=>JSON.parse(l));
    assert(lines.length<80);assert.equal(lines.at(-1).i,199);
    assert.doesNotThrow(()=>faultLog(join(dir,'missing/x'))({}));
  }finally{rmSync(dir,{recursive:true});}
});
