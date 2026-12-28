// End-to-end checks of the SIMULATED system: the real firmware image in the emulated
// RP2040, the modelled bench, and the project's real host and commissioning code.
// A pass here says nothing about physical hardware.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {World} from '../src/world.mjs';
import {commission} from '../src/commission-sim.mjs';

const candidate=process.env.RD01_TEST_FW02==='1';
const world=new World({persist:false,...(candidate?{
  firmware:new URL('../../V2-firmware-02/artifacts/rd01_v2.uf2',import.meta.url),
  enforceRelease:true
}:{})});
const controller=()=>world.host.store.snapshot().controller;
const requestId=()=>Array.from({length:32},()=>Math.floor(Math.random()*16).toString(16)).join('');
let lease=null;
/** Advances time while renewing the operator lease, as the tablet page does every 250 ms. */
async function run(ms,until=()=>false){
  for(let t=0;t<ms;t+=250){
    if(lease)try{world.host.control.renew(lease);}catch{lease=null;}
    await world.advance(250);
    if(until())return true;
  }
  return until();
}
const headError=target=>Math.abs(((world.bench.head.deg-target+540)%360)-180);

test('boots uncommissioned with unknown heading and motor outputs off',async()=>{
  await world.advance(1500);
  const c=controller();
  assert.equal(c.state,'UNCOMMISSIONED');assert.equal(c.yaw_deg,null);assert.equal(c.reference_valid,false);
  assert.equal(world.bench.snapshot().pins.enn,true);
  assert.throws(()=>world.host.control.acquire({motion_enabled:true}),/commissioning record required/);
});

test('real commissioning client commissions the virtual droid and writes the flash journal',async()=>{
  const job=commission(world);let result=null;job.then(r=>{result=r;});
  while(!result)await world.advance(250);
  assert.equal(result.ok,true,JSON.stringify(result).slice(0,400));
  assert.equal(result.status.persisted_commissioned,1);
  if(candidate){
    assert.equal(world.bench.tmc.timing.collisions,0);
    assert.ok(world.bench.tmc.timing.minReplyGapUs>=150);
    console.log('FW02 commissioning UART',world.bench.tmc.timing);
  }
  assert.deepEqual(world.bench.board.qspi.stats,{erases:1,programs:2});
  await world.advance(500);assert.equal(controller().state,'UNHOMED');
});

test('commissioning survives a power cycle and never re-enables motion',async()=>{
  world.bench.board.setPower(false);await world.advance(1200);   // the host treats reports older than 750 ms as absent
  assert.equal(controller(),null);
  world.bench.board.setPower(true);world.bench.tmc.powerOn();await world.advance(4000);
  const c=controller();assert.equal(c.state,'UNHOMED');assert.equal(c.yaw_deg,null);
  assert.equal(world.bench.driverEnabled,false);
});

test('explicit Enable homes; Yaw turns the real head; lamp follows',async()=>{
  assert.equal(world.host.control.snapshot().can_acquire,true);
  lease=world.host.control.acquire({motion_enabled:true}).lease;
  assert.ok(await run(60000,()=>controller()?.state==='READY'),'reached READY');
  assert.ok(headError(0)<2,`home error ${headError(0)} deg`);
  world.host.control.command({lease,request_id:requestId(),action:'YAW',argument_mdeg:90000});
  assert.ok(await run(20000,()=>world.host.control.operation?.status==='completed'),'yaw completed');
  assert.ok(headError(90)<2,`head at ${world.bench.head.deg}`);
  world.host.control.command({lease,request_id:requestId(),action:'LAMP',argument_mdeg:1000});
  await run(500);assert.equal(world.bench.snapshot().lamp_on,true);
});

test('a slip at idle is not seen until the next HOME crossing, then faults',async()=>{
  world.bench.slip(15);await run(2000);
  assert.deepEqual(controller().faults,[]);
  world.host.control.command({lease,request_id:requestId(),action:'YAW',argument_mdeg:300000});
  assert.ok(await run(30000,()=>controller()?.faults.includes('reference')),'reference fault raised');
  assert.equal(controller().state,'REFERENCE_FAULT');assert.equal(controller().yaw_deg,null);
  assert.equal(world.bench.snapshot().lamp_on,false);
  await run(1000);assert.equal(world.bench.driverEnabled,false);lease=null;
});

test('reference fault clears only with a fresh Enable; link loss centres then halts',async()=>{
  await world.advance(3500);
  lease=world.host.control.acquire({motion_enabled:true}).lease;
  assert.ok(await run(60000,()=>controller()?.state==='READY'),'re-homed');
  world.host.control.command({lease,request_id:requestId(),action:'YAW',argument_mdeg:45000});
  assert.ok(await run(15000,()=>world.host.control.operation?.status==='completed'));
  world.bench.setFault('linkCut',true);lease=null;
  await world.advance(12000);
  assert.ok(headError(0)<2,`centred after link loss, head ${world.bench.head.deg}`);
  assert.equal(world.bench.driverEnabled,false);
  world.bench.setFault('linkCut',false);await world.advance(5000);
  assert.equal(controller().state,'HALTED');assert.equal(world.host.control.snapshot().session_active,false);
});

test('stuck Hall signal: reference fault first, hard sensor fault when the re-home search fails, cleared only by a controller restart',async()=>{
  lease=world.host.control.acquire({motion_enabled:true}).lease;
  assert.ok(await run(10000,()=>controller()?.state==='READY'));
  world.bench.setFault('hallWire','short');                       // HOME_IN held low: magnet always "present"
  world.host.control.command({lease,request_id:requestId(),action:'YAW',argument_mdeg:180000});
  assert.ok(await run(20000,()=>controller()?.faults.includes('reference')),'missing Hall edge raises a reference fault');
  lease=null;await world.advance(4000);
  lease=world.host.control.acquire({motion_enabled:true}).lease;  // operator re-enables without repairing the wire
  assert.ok(await run(60000,()=>controller()?.faults.includes('sensor-wiring')),'failed HOME search latches the sensor fault');
  assert.equal(controller().state,'HARD_FAULT');
  lease=null;await world.advance(1000);assert.equal(world.bench.driverEnabled,false);
  world.bench.setFault('hallWire','ok');await world.advance(4000);
  assert.ok(controller().faults.includes('sensor-wiring'),'still latched after the wire is repaired');
  assert.throws(()=>world.host.control.acquire({motion_enabled:true}),/Hard fault/);
  world.bench.board.reset('run-pin reset');await world.advance(4500);
  assert.deepEqual(controller().faults,[]);assert.equal(controller().state,'UNHOMED');
});
