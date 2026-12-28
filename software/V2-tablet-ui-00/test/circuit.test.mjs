import test from 'node:test';
import assert from 'node:assert/strict';
import {trace,lasting} from '../public/circuit.mjs';

const make=(fault,error,more={})=>({status:{camera:{status:'observing'},controller:{state:fault?'HARD_FAULT':'READY',boot:'b1',age_ms:20,
  faults:fault?['driver']:[],hall_ready:true,sensors_valid:!fault,uptime_ms:19362946}},host:{cpu_temp_c:50.4},
  motor:{boot:'b1',ok:!fault,raw:0,overtemp:false,communication_fault:!!fault,first_error:error??null,recovery:{phase:fault?'locked':'idle',count:0},...more}});

test('the fault recorded on 2026-12-27 is placed on the Pico to driver line',()=>{
  const t=trace(make(true,{code:4,register:111,bytes:2,echo:false,at_ms:15346691},{recovery:{phase:'locked',count:1}}),90);
  assert.equal(t.nodes.line[0],'fail');assert.equal(t.wires.send,'fail');
  assert.equal(t.nodes.pico[0],'ok');assert.equal(t.nodes.ring[0],'ok');assert.equal(t.nodes.home[0],'ok');
  for(const part of ['driver','motor','lamps'])assert.equal(t.nodes[part][0],'idle',part);
  assert.match(t.detail,/Only 2 of 4 bytes/);assert.match(t.where,/GP4, R1 or GP5/);
  assert.match(t.since,/1 h 6 min.*1 time .*Locked/);
});
test('each kind of driver failure marks the part it proves',()=>{
  const part=(code,echo,bytes=0)=>{const t=trace(make(true,{code,register:2,bytes,echo,at_ms:1783}));return t.nodes.line[0]+'/'+t.nodes.driver[0];};
  assert.equal(part(2,false),'fail/idle');assert.equal(part(3,true,4),'ok/fail');assert.equal(part(4,true,9),'ok/fail');
  assert.equal(part(4,false,8),'fail/idle');assert.equal(part(5,true,12),'warn/warn');assert.equal(part(7,true,12),'ok/warn');
  const none=trace(make(true));assert.equal(none.nodes.line[0],'warn');assert.match(none.detail,/not reported the exact cause/);
  assert.equal(trace(make(true,null,{overtemp:true})).nodes.driver[1],'Too hot');
});
test('nothing past a silent part is called working',()=>{
  const off=trace(null);
  for(const [id,[state]] of Object.entries(off.nodes))assert.equal(state,id==='tablet'?'ok':'idle',id);
  assert.equal(off.wires.wifi,'fail');
  const r=make(false);r.status.controller=null;
  const t=trace(r);assert.equal(t.nodes.pico[0],'fail');
  for(const id of ['supply','line','driver','home','motor','lamps'])assert.equal(t.nodes[id][0],'idle',id);
});
test('a line that came back is still suspect, and untested parts stay grey when all is well',()=>{
  const back=trace(make(false,null,{recovery:{phase:'restored',count:1}}));
  assert.equal(back.nodes.line[0],'warn');assert.match(back.title,/dropped out earlier/);
  const good=trace(make(false));
  assert.equal(good.title,'No fault reported');assert.equal(good.nodes.motor[0],'idle');assert.equal(good.nodes.lamps[0],'idle');
  const other=make(false);other.motor.boot='old';assert.equal(trace(other).nodes.driver[0],'idle');
  const magnet=make(false);magnet.status.controller.hall_ready=false;assert.equal(trace(magnet).nodes.home[0],'fail');
  assert.equal(lasting(59000),'less than a minute');assert.equal(lasting(3600000),'1 h 0 min');
});
