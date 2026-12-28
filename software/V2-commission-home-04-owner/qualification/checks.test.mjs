import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewed,issues} from './evidence.mjs';
import {qualify} from './session.mjs';
import {issues as strict} from '../../V2-commission-home-04/qualification/evidence.mjs';
const doc=JSON.parse(readFileSync(new URL('physical.json',import.meta.url)));
test('owner profile matches recorded mechanical evidence only',()=>{
 assert.deepEqual(issues(doc),[]);
 assert.equal(doc.pinion_teeth_inferred,20);
 assert.equal(doc.clockwise_positive,true);
 assert.equal(doc.nominal_forward_deg,0);
 assert.equal(doc.vehicle_yaw_measured_deg,null);
 assert.ok(strict(doc).length);
});
for(const key of Object.keys(doc))test('cannot omit '+key,()=>{
 const e=reviewed();delete e[key];assert.ok(issues(e).length);
});
for(const key of Object.keys(doc.unmeasured))test('cannot pass a substitute value for '+key,()=>{
 const e=reviewed();e.unmeasured[key]=0;assert.ok(issues(e).length);
});
test('cannot upgrade scope or allow lamps',()=>{
 for(const delta of [{thermal_review_passed:true},{lamps_allowed:true},{lamps_installed:true},{clockwise_positive:false},{nominal_forward_deg:20}])
   assert.ok(issues({...doc,...delta}).length);
});
test('revision 3 blocked before BEGIN',async()=>{
 const tx=[];
 const boot='b99b3396';
 const cli={now:()=>1,clock:{probe:()=>0},wait:async()=>({boot}),lastTelemetry:{boot,sampled_at:0},request:async(op,[page])=>{
   tx.push([op,page]);return {page,fields:JSON.parse(readFileSync(new URL('../review/pico.jsonl',import.meta.url),'utf8').split('\n').find(x=>x.startsWith('{"page":'+page+',')))};
 }};
 await assert.rejects(qualify({cli,evidence:doc,present:()=>true,wait:async()=>{}}),/Requires Motion-04/);
 assert.deepEqual(tx,[['READ',0],['READ',12],['READ',2]]);
});
