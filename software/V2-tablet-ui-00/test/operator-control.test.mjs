import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OperatorControl} from '../host/operator-control.mjs';
import {ObservationStore} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {encodeLine,parseTelemetry} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';

function rig(initial={}){
  let now=1000;
  const boot='ab1234cd',sent=[],clock=()=>now,store=new ObservationStore(clock);
  const ctl=new OperatorControl({store,clock});
  ctl.attach(line=>sent.push(line.split('|')[5]),{commandDeadline:()=>now+300,sampledAt:clock});
  function report({id=boot,state=8,mask=1,seq=111,hall=1,sensors=1,temp=2200}={}){
    const c=parseTelemetry(encodeLine(['RV2','T',id,++now,state,mask,-1,0,1,hall,temp,1,1,seq,0,0,sensors]).trim());
    assert.ok(store.ingestController(c,now));ctl.telemetry(c);
  }
  for(;now<=4200;now+=99)report(initial);
  const {lease}=ctl.acquire({motion_enabled:true});
  const ack=(accepted=1,mask=0,seq=112)=>ctl.acknowledgement(
    encodeLine(['RV2','A',boot,seq,accepted,2,mask,now]).trim());
  const command=action=>ctl.command({lease,request_id:'a'.repeat(32),action});
  return {ctl,store,report,ack,command,sent,lease,advance:ms=>{now+=ms;}};
}

for(const overlap of [false,true])test('explicit recovery, prior report in flight = '+overlap,()=>{
  const {ctl,store,report,ack,command,sent,advance}=rig();
  if(overlap){report();advance(160);report();ctl.tick();}
  assert.deepEqual(store.snapshot().controller.faults,['reference']);
  assert.equal(ctl.snapshot().session_active,true);
  assert.equal(ctl.snapshot().session_ready,false);
  assert.deepEqual(sent,['ENABLE']);
  assert.throws(()=>command('YAW'),/ENABLE not acknowledged/);
  assert.equal(ack(1,0,110),false);
  assert.equal(ctl.snapshot().session_ready,false);
  assert.ok(ack());
  report({state:2,mask:0,seq:112});
  assert.equal(ctl.snapshot().session_ready,true);
  assert.equal(ctl.snapshot().actions.yaw,false);
  assert.throws(()=>command('YAW'),/HOME reference required/);
});
for(const [reason,change] of Object.entries({
  'controller saw Enable':{seq:112}, 'another command':{seq:113},
  'mixed faults':{mask:3}, 'driver fault':{mask:4,state:9},
  'invalid sensors':{sensors:0}, 'Hall unavailable':{hall:0},
  'hot controller':{temp:4100}, 'controller reboot':{id:'bc1234de'}
}))test('cancel pending recovery on '+reason,()=>{
  const {ctl,report,ack}=rig();
  report();report(change);
  assert.equal(ctl.snapshot().session_active,false);
  assert.equal(ack(),false);
});
test('a new reference loss cancels an ordinary Enable',()=>{
  const {ctl,report,ack}=rig({state:1,mask:0});
  report();
  assert.equal(ctl.snapshot().session_active,false);
  assert.equal(ack(),false);
});
test('an acknowledged recovery cannot ignore another reference report',()=>{
  const {ctl,ack,report}=rig();
  report();assert.ok(ack());report();
  assert.equal(ctl.snapshot().session_active,false);
});
for(const action of ['STOP','DISABLE','release','disconnect','reject','fault ACK','timeout','stale'])test(action+' wins over a pending recovery',()=>{
  const {ctl,lease,report,ack,advance,command,sent}=rig();
  report();
  switch(action){
    case 'disconnect':ctl.detach();break;
    case 'release':ctl.release(lease);break;
    case 'reject':assert.ok(ack(0));break;
    case 'fault ACK':assert.ok(ack(1,1));break;
    case 'timeout':advance(300);report();advance(101);ctl.tick();break;
    case 'stale':advance(351);ctl.tick();break;
    default:command(action);assert.equal(sent.at(-1),action);
  }
  assert.equal(ctl.snapshot().session_active,false);
  assert.equal(ack(),false);
  assert.ok(!sent.includes('HEARTBEAT'));
});
