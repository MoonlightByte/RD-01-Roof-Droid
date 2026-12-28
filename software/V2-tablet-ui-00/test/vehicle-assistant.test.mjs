import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {diagnosticRows,intent,sections,summary} from '../public/vehicle-assistant.mjs';
import {speedDial,inspection} from '../public/vehicle-art.mjs';

test('vehicle voice page names exist in the installed local grammar and wrap in both directions',()=>{
  const java=readFileSync(new URL('../../V2-tablet-app-00/src/org/rd01/copilot/Voice.java',import.meta.url),'utf8');
  const routes=['show vehicle','show telemetry','show power','show tires','show driver','show sight line',
    'show debrief','run diagnostics','show adapter'];
  for(const [i,name] of routes.entries()){
    assert.ok(java.includes('"'+name+'"'));
    assert.equal(intent(name).id,sections[i]);
    assert.equal(intent('next page',sections[i]).id,sections[(i+1)%routes.length]);
    assert.equal(intent('previous screen',sections[i]).id,sections.at(i-1));
  }
  for(const reserved of ['stop','turn around','look left','gear','next page','skip startup','check the door'])
    assert.equal(intent(reserved),null);
  assert.equal(intent('show me the battery').id,'power');
  assert.equal(intent('show me','live','Check the supply').id,'power');
  assert.equal(intent('show the problem','live','Front left pressure falling').id,'service');
});

test('startup check evaluates evidence independently and distinguishes pending from failed',()=>{
  const x={state:{link:'ok',gear:'P',volts:14.1,charge:0,wheels:true},car:{values_assumed:false},
    controller:{sensors_valid:true,reference_valid:true,age_ms:10,faults:[]},
    latency:70,online:true,picture:true,frameAge:100,gpsAge:900};
  let r=diagnosticRows(x);
  assert.equal(r.length,9);
  assert.ok(r.every(v=>v.status==='ready'));
  assert.equal(r[6].value,'0.0%');
  x.controller.faults=['driver'];x.gpsAge=8000;x.frameAge=1700;x.car.values_assumed=true;
  r=diagnosticRows(x);
  assert.equal(r[1].status,'fault');
  assert.match(summary(r),/fault/);
  for(const i of [3,4,5])assert.equal(r[i].status,'wait');
  const offline=diagnosticRows({...x,online:false,gpsAge:350});
  assert.deepEqual(offline.filter(v=>v.status==='ready').map(v=>v.name),['Location']);
  assert.match(summary(offline),/Waiting for the droid/);
});

test('instrument text cannot inject markup or imply missing speed is zero',()=>{
  assert.match(speedDial(null,'P',null,null),/>—<\/text>/);
  assert.doesNotMatch(inspection('tires',['<script>','—','—','—'],-1),/<script>/);
});
