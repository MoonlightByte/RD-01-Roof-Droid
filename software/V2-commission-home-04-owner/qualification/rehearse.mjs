// Simulator only. No serial port, saved state, command line options or fixture export.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {World} from '../../V2-simulator-00/src/world.mjs';
import {CommissionClient} from '../host/client.mjs';
import {synchronize,stage,commit,verify} from './protocol.mjs';
import {qualify} from './session.mjs';
import {issues} from './evidence.mjs';
const firmware=new URL('../../V2-commission-home-04/artifacts/rd01-motion-04.uf2',import.meta.url);
const w=new World({persist:false,firmware,enforceRelease:true});
const {bench,host}=w;host.detach();
bench.head.deg=bench.head.commandDeg=15;
const wait=ms=>w.sleep(ms);
const connect=()=>{
  const cli=new CommissionClient({clock:host.now,timeout:6000,send:line=>bench.hostToPico(Buffer.from(line))});
  bench.fromPico=b=>cli.bytes([b]);
  return cli;
};
let cli=connect();
const empty={};
const sample=JSON.parse(readFileSync(new URL('physical.json',import.meta.url)));
assert.deepEqual(issues(sample),[]);
async function run(){
  console.log('SIMULATION ONLY · Motion-04 · memory-only flash');
  await wait(650);
  // A second operator process starts with no local command history.
  await cli.request('READ',[0]);await cli.request('READ',[3]);
  cli=connect();
  const options={cli,wait,present:()=>true,evidence:sample,log:event=>{
    if(event.event==='target'||event.event==='scan'||event.event==='verify')console.log(event);
  },review:async(phrase,details)=>{
    await wait(1100);
    if(phrase.startsWith('ACCEPT WINDOWS')){
      const reviewed={boot:cli.boot,...details};
      await assert.rejects(stage(cli,{...reviewed,boot:'wrong'},sample),/boot changed/);
      assert.equal(bench.board.qspi.stats.erases,0);
    }else{
      for(const [op,n] of [['EVIDENCE',15],['EVIDENCE',3],['LAMP',1],['LAMP',1000]]){
        await cli.request('KEEP');
        await assert.rejects(cli.request(op,[n]),/rejected/);
        assert.equal(bench.snapshot().lamp_on,false);
      }
      assert.equal((await cli.request('READ',[0])).fields.evidence_mask,7);
      console.log('PASS lamp output and incompatible evidence rejected');
      await assert.rejects(commit(cli,details,'SAVE'),/approval required/);
      await assert.rejects(commit(cli,{...details,total:details.total+1},phrase),/Record changed/);
      assert.equal(bench.board.qspi.stats.erases,0);
      console.log('PASS mismatched approval and changed position blocked before flash');
    }
    return phrase;
  }};
  await assert.rejects(qualify({...options,evidence:empty}),/Mechanical review incomplete/);
  await assert.rejects(qualify({...options,present:()=>false}),/Operator link lost/);
  assert.equal(cli.trace.filter(row=>row.direction==='tx').length,0);
  console.log('PASS incomplete evidence and absent operator blocked before any command');
  if(process.argv.includes('--drop')){
    const started=cli.now();
    await assert.rejects(qualify({...options,present:()=>cli.now()-started<4500}),/Operator link lost/);
    await wait(1200);
    const s=(await cli.request('READ',[0])).fields;
    assert.ok(!s.active&&!s.persisted_commissioned&&!s.evidence_mask&&!bench.driverEnabled);
    assert.equal(bench.board.qspi.stats.erases,0);
    assert.ok(bench.tmc.stepsSeen>0);
    console.log('PASS simulated operator loss during scan, driver off and no flash writes');
    return;
  }
  const record=await qualify(options).catch(error=>{
    console.error(cli.trace.filter(r=>r.direction==='tx'&&r.line.startsWith('RV2|K|')).slice(-40).map(r=>[r.at,r.line.split('|').slice(5,7)]));
    throw error;
  });
  const requests=cli.trace.filter(r=>r.direction==='tx'&&r.line.startsWith('RV2|K|'));
  const times=requests.filter(r=>['BEGIN','KEEP','FINISH'].includes(r.line.split('|')[5])).map(r=>r.at);
  const gap=Math.max(...times.slice(1).map((t,i)=>t-times[i]));
  console.log('Longest simulated session heartbeat gap in ms',gap);
  assert.ok(gap<1000);
  assert.equal(bench.driverEnabled,false);
  assert.deepEqual(bench.board.qspi.stats,{erases:1,programs:2});
  await assert.rejects(verify(cli,record,{cold:true}),/new controller boot/);
  bench.board.setPower(false);await wait(1200);bench.board.setPower(true);bench.tmc.powerOn();
  const fresh=connect();await wait(1500);await synchronize(fresh,wait);
  console.log('After simulated cold start',await verify(fresh,record,{cold:true}));
  assert.equal(bench.driverEnabled,false);assert.equal(bench.snapshot().lamp_on,false);
  console.log('PASS virtual persistence and idle cold restart');
  host.attach();await wait(4500);
  assert.equal(bench.driverEnabled,false);
  const {lease}=host.control.acquire({motion_enabled:true});
  const until=async condition=>{
    for(let n=0;n<340;n++){
      host.control.renew(lease);await wait(200);
      assert.equal(bench.snapshot().lamp_on,false);
      if(condition())return;
    }
    throw Error('Timeout waiting for normal controller receipt');
  };
  await until(()=>host.store.snapshot().controller?.state==='READY');
  const send=(id,action,argument_mdeg)=>host.control.command({lease,request_id:id.repeat(32),action,argument_mdeg});
  send('a','LAMP',1000);
  await until(()=>host.control.lampOperation?.status==='rejected');
  send('b','LAMP',0);
  await until(()=>host.control.lampOperation?.status==='completed');
  send('c','YAW',90000);
  await until(()=>host.control.operation?.status==='completed');
  assert.ok(Math.abs(bench.head.deg-90)<2);
  send('d','CENTRE',0);
  await until(()=>host.control.operation?.status==='completed');
  send('e','STOP',0);await wait(800);
  assert.equal(host.store.snapshot().controller.state,'HALTED');
  assert.equal(bench.driverEnabled,false);
  assert.equal(bench.snapshot().lamp_on,false);
  console.log('PASS after restart: explicit enable, lamp-on refused, off accepted, pan, centre, stop');
}
let done=false;
const job=run().finally(()=>{done=true});job.catch(()=>{});
while(!done&&w.ms<250000)await w.advance(25);
assert.ok(done);await job;
