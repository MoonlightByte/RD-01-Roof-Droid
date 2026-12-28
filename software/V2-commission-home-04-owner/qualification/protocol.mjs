// One supervised Motion-04 session, using the existing local CommissionClient.
// No transport, automatic operator confirmation, or command retry here.
import assert from 'node:assert/strict';
import {checkCurrent} from '../host/profile.mjs';
import {driverSample} from '../host/driver.mjs';
import {issues} from './evidence.mjs';

const wrap=x=>(x%9680+9680)%9680;
async function read(cli,page){
  const reply=await cli.request('READ',[page]);
  assert.equal(reply.page,page,'Unexpected controller page');
  return reply.fields;
}
// A previous local session may have consumed setup sequence numbers on this boot.
// Obtain fresh telemetry under a clock proof before the first numbered request.
export async function synchronize(cli,wait){
  const proof=await cli.wait('clock',cli.clock.probe());
  await wait(250);
  const t=cli.lastTelemetry;
  assert.ok(t&&t.boot===proof.boot&&cli.now()-t.sampled_at<=350,'No fresh controller sequence');
  cli.boot=proof.boot;
}
export function validateScans(negative,positive){
  const scans=[negative,positive];
  for(const [i,s] of scans.entries()){
    assert.ok(s.scan_done===1&&s.on_count===1&&s.off_count===1&&s.session_active===1&&s.direction_ack===1,
      'Expected one entry and one exit from each fresh scan');
    for(const x of [s.on_phase,s.off_phase])assert.ok(Number.isInteger(x)&&x>=0&&x<9680);
    const width=wrap((i?1:-1)*(s.off_phase-s.on_phase));
    assert.ok(width>=2&&width<=1210,'Invalid Hall window width');
  }
  const centre=wrap(negative.on_phase-Math.floor(wrap(negative.on_phase-negative.off_phase)/2));
  return {windows_set:1,on_negative:wrap(negative.on_phase-centre),off_negative:wrap(negative.off_phase-centre),
    on_positive:wrap(positive.on_phase-centre),off_positive:wrap(positive.off_phase-centre),
    tolerance_steps:12,home_speed_mdeg_s:6000,approach_positive:0};
}
function health(cli,state){
  const t=cli.lastTelemetry;
  assert.ok(t&&t.boot===cli.boot&&cli.now()-t.sampled_at<=350&&t.state===state,
    'Require fresh '+state+' telemetry on this boot');
  assert.ok(!t.faults.length&&t.sensors_valid&&t.hall_ready&&!t.lamp_enabled&&
    t.temperature_valid&&t.temperature_c>=0&&t.temperature_c<=(t.onchip_temperature?40:45),
    'Inspect fault, sensor, lamp or controller temperature');
}
async function config(cli){
  const cap=await read(cli,12),windows=await read(cli,1),driver=await read(cli,2);
  assert.ok(cap.revision===4&&cap.irun===15&&cap.ihold===9&&cap.max_speed===18,'Motion-04 required');
  const link=await read(cli,13);
  assert.ok(link.journal_schema===5&&!link.lamp_allowed&&!link.lamp_session&&!link.bus_fault,
    'Unexpected lamp permission, bus failure or calibration format');
  checkCurrent(driver);
  const feedback=driverSample(driver,await read(cli,7),false,cli.now());
  assert.ok(feedback.ok&&feedback.standstill&&!feedback.otpw&&!feedback.overtemp&&
    !feedback.warnings&&!(feedback.raw&60),'Driver status or standstill failed');
  const regs=await read(cli,4);
  assert.ok(regs.register_match===1&&regs.positive_dir_high===1&&regs.IHOLD_IRUN===0x10f09&&
    regs.CHOPCONF_actual===0x15020053,'Driver registers or polarity changed');
  return {windows,driver,record_code:regs.record_code,positive_dir_high:regs.positive_dir_high};
}
async function stopped(cli,expected,mask){
  const s=await read(cli,0);
  assert.ok(s.active===1&&s.bench_commissioned_RAM===1&&!s.persisted_commissioned&&s.state_id===7&&
    s.sequence_stage===10&&s.scan_mask===3&&!s.fault_mask&&s.evidence_mask===mask,
    'Require fresh stage 10, both scans, STOP and no prior qualification');
  // A full register review spans several serial round trips. Refresh the
  // existing supervised session only after proving STOP and the expected stage.
  // The foreground adapter still requires live operator presence on every send.
  await cli.request('KEEP');
  const first=await read(cli,3);
  const scans=[await read(cli,5),await read(cli,6)];
  assert.deepEqual(validateScans(...scans),expected,'Captured windows changed');
  await cli.request('KEEP');
  const cfg=await config(cli);
  assert.deepEqual(cfg.windows,expected,'Readback differs from reviewed windows');
  const last=await read(cli,3);
  assert.ok(last.hall_active===1&&last.hall_ready===1&&!last.hall_overflow&&last.reference_valid===1&&
    last.yaw_mdeg>=0&&Math.min(last.yaw_mdeg,360000-last.yaw_mdeg)<=1000&&
    first.emitted_total===last.emitted_total&&first.phase_count===last.phase_count,'Check HOME and position');
  health(cli,'HALTED');
  return {...cfg,scans,total:last.emitted_total,boot:cli.boot};
}
// The caller keeps the foreground heartbeat running during human review.
export async function stage(cli,reviewed,evidence){
  assert.deepEqual(issues(evidence),[],'Physical evidence incomplete');
  assert.equal(cli.boot,reviewed.boot,'Calibration boot changed');
  await cli.request('LAMP',[0]);
  const before=await stopped(cli,reviewed.windows,0);
  assert.deepEqual(before.scans,reviewed.scans,'Scans differ from review');
  await cli.request('EVIDENCE',[7]);
  const after=await stopped(cli,reviewed.windows,7);
  assert.deepEqual({...before,record_code:after.record_code},after,'Session changed');
  assert.ok(after.record_code>0,'No confirmable code');
  return after;
}
export async function commit(cli,record,confirmation){
  assert.equal(confirmation,'SAVE '+record.boot+' '+record.record_code,'Explicit record approval required');
  assert.equal(cli.boot,record.boot,'Calibration boot changed');
  assert.deepEqual(await stopped(cli,record.windows,7),record,'Record changed since approval');
  await cli.request('CONFIRM',[record.record_code,1]);
  health(cli,'HALTED');
  try{await cli.request('FINISH');}
  catch(error){throw Error('Save outcome unknown. Read back before any further action. '+error.message);}
}
export async function verify(cli,record,{cold=false}={}){
  const s=await read(cli,0);
  assert.ok(!s.active&&s.persisted_commissioned===1&&s.evidence_mask===7&&s.state_id===1&&!s.fault_mask,
    'Expected a qualified, idle UNHOMED controller');
  if(cold)assert.notEqual(cli.boot,record.boot,'Need a new controller boot');
  else assert.equal(cli.boot,record.boot);
  const cfg=await config(cli);
  for(const k of Object.keys(cfg))assert.deepEqual(cfg[k],record[k],'Stored '+k+' changed');
  const raw=await read(cli,3);
  assert.equal(raw.emitted_total,cold?0:record.total,'Unexpected step count');
  assert.equal(raw.reference_valid,0);
  health(cli,'UNHOMED');
  return {boot:cli.boot,state:'UNHOMED',steps:raw.emitted_total,record_code:cfg.record_code};
}
