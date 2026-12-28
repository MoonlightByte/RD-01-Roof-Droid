// Local operator procedure. Use with the foreground Pi operator's exclusive
// CommissionClient. The caller checks operator presence on every serial send.
import assert from 'node:assert/strict';
import {preflight} from '../host/preflight.mjs';
import {issues} from './evidence.mjs';
import {synchronize,stage,commit,verify,validateScans} from './protocol.mjs';
import {checkCurrent} from '../host/profile.mjs';

export async function qualify({cli,evidence,wait,present,review,log}){
  const evidenceCopy=structuredClone(evidence);
  assert.deepEqual(issues(evidenceCopy),[],'Mechanical review incomplete');
  const active=()=>assert.ok(present()&&!cli.cancelled,'Operator link lost');
  const send=(op,...args)=>{active();return cli.request(op,args);};
  const read=async n=>{
    const r=await send('READ',n);
    assert.equal(r.page,n);
    return r.fields;
  };
  let opened=false,submitted=false;
  async function keep(n){
    for(let j=0;j<n;j++){await send('KEEP');await wait(110);}
  }
  async function approve(phrase,details){
    active();
    log({event:'review',phrase,details});
    // Review is synchronous from the controller's point of view. Wait here
    // with KEEP only, never repeat a movement or advance on a timeout.
    let answer,done=false,error;
    Promise.resolve(review(phrase,structuredClone(details))).then(
      value=>{answer=value;done=true;},reason=>{error=reason;done=true;});
    const end=cli.now()+90000;
    while(!done){
      assert.ok(cli.now()<end,'Review timeout');
      await keep(1);
    }
    active();
    if(error)throw error;
    assert.equal(answer,phrase,'Review declined or mismatched');
    return answer;
  }
  const observe=async(predicate,timeout)=>{
    const t=await cli.waitState(t=>{
      active();
      assert.ok(t.hall_ready&&t.sensors_valid&&t.temperature_valid&&t.temperature_c>=0&&
        t.temperature_c<=(t.onchip_temperature?40:45),'Check sensor and temperature status');
      return predicate(t);
    },{timeout,wait});
    return t;
  };
  try{
    active();
    await synchronize(cli,wait);
    const s=await read(0),cap=await read(12);
    assert.ok(!s.active&&!s.persisted_commissioned&&!s.fault_mask&&s.state_id===0,'Expected idle uncommissioned controller');
    checkCurrent(await read(2));
    assert.equal(cap.revision,4,'Requires Motion-04. No BEGIN sent.');
    await wait(230);
    const initial=await read(3);
    assert.ok(initial.hall_ready&&!initial.hall_overflow&&!initial.hall_active,'Start clear of the Hall window');
    const boot=cli.boot;
    const driver=await preflight(cli,wait,present);
    const link=await read(13);
    assert.ok(!link.bus_fault&&!link.lamp_allowed&&!link.lamp_session&&link.journal_schema===5,
      'Review prior driver fault or hardware profile before setup');
    log({event:'preflight',boot,initial,driver,evidence:evidenceCopy});
    opened=true;
    await send('BEGIN',1,1);await send('DRIVER',0,110,500,300,8,1);await send('DIRECTION',1);
    const scans=[];
    for(const d of [-1,1]){
      await keep(5);
      const r=await read(4);
      assert.ok(r.register_match&&r.positive_dir_high===1&&r.IHOLD_IRUN===0x10f09,'Driver setup failed');
      const before=await read(3);
      await send('SCAN',d);
      await observe(t=>t.state==='BENCH_SCAN',800);
      await observe(t=>t.state==='UNCOMMISSIONED',35000);
      await keep(3);
      const after=await read(3),travel=after.emitted_total-before.emitted_total;
      const scan=await read(d===-1?5:6);
      assert.ok(travel>=9680&&travel<=12100&&!after.hall_active&&scan.scan_done&&
        scan.on_count===1&&scan.off_count===1&&!scan.window_ack,'Check Hall scan');
      scans.push(scan);log({event:'scan',d,scan,travel});
    }
    const windows=validateScans(...scans);
    await approve('ACCEPT WINDOWS '+boot,{scans,windows});
    await send('WINDOWS',12,6000,0,1,1);
    await keep(4);
    assert.deepEqual(await read(1),windows);
    await send('LAMP',0);
    for(const [action,arg,target,mode,index] of [[1,0,0,'HOMING',2],[2,90000,90,'PANNING',4],
      [3,0,0,'CENTERING',6],[2,270000,270,'PANNING',8],[3,0,0,'CENTERING',10]]){
      await send('MOVE',action,arg);
      await observe(t=>t.state===mode,800);
      const t=await observe(t=>t.state==='READY'&&t.reference_valid&&
        Math.abs((t.yaw_deg-target+540)%360-180)<=1,action===1?63000:30000);
      await keep(5);
      const pos=await read(3);
      assert.equal(Boolean(pos.hall_active),target===0);
      assert.equal((await read(0)).sequence_stage,index);
      log({event:'target',target,yaw:t.yaw_deg,stage:index});
    }
    await send('MOVE',5,0);await keep(5);
    const reviewed={boot,windows,scans:scans.map(scan=>({...scan,window_ack:1}))};
    active();
    const record=await stage(cli,reviewed,evidenceCopy);
    // The logger must persist this record before the irreversible write.
    await log({event:'pending-save',record,evidence:evidenceCopy});
    const answer=await approve('SAVE '+boot+' '+record.record_code,record);
    active();
    await send('KEEP');
    await commit(cli,record,answer);
    submitted=true;
    await wait(750);
    const saved=await verify(cli,record);
    log({event:'verify',saved});
    return record;
  }finally{
    if(opened&&!submitted)await cli.request('ABORT').catch(e=>log({event:'abort-error',message:e.message}));
  }
}
