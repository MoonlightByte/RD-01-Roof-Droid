// Single prototype, owner-selected mechanical scope. No data from a simulator.
// Compare the input with a review derived from this package's verified files.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import assert from 'node:assert/strict';
const load=file=>readFileSync(new URL('../review/'+file,import.meta.url),'utf8').trim();
const rows=file=>load(file).split(/\r?\n/).slice(1).map(s=>s.split(',').map(Number));
function review(){
  const o=JSON.parse(load('owner.json')),g=JSON.parse(load('geometry.json'));
  assert.ok(o.source==='physical'&&o.wiring_retained&&o.assembled_clearance&&o.lamps_installed===false);
  for(const name of ['camera_appears_forward_at_home','head_fully_assembled_and_free_to_turn',
                     'no_clicking_skipping_or_binding_reported_on_final_run','no_noticeable_overheating_reported'])
    assert.equal(o.owner_observations[name],true);
  assert.ok(g.hall_azimuth===270&&Math.abs(g.camera_clockwise_from_magnet-90)<.001&&
    Math.abs(g.nominal_forward_deg)<.001&&g.j7_azimuth===0&&g.applied_offset_deg===0&&g.as_fitted_vehicle_yaw_deg===null);
  const turns=rows('returns.csv').slice(0,9),flow=rows('screen-flow.csv');
  assert.ok(turns.length===9&&turns.every(([id,,,p,h,x],i)=>id===i+1&&p===9680&&h===1&&Math.abs(x)<=3.8));
  assert.ok(flow.length===221&&flow.every(([id,,d,x])=>Number.isInteger(id)&&id>=1&&id<=9&&Math.abs(d)===1&&d*x<0));
  assert.equal(new Set(flow.map(r=>r[0])).size,9);
  assert.equal(new Set(flow.map(r=>r[2])).size,2);
  const bits=load('tooth-count.log').split(/\r?\n/).slice(2);
  assert.ok(bits.length===4&&bits.every(x=>Number(x.split(' ')[2])===20));
  const p=Object.fromEntries(load('pico.jsonl').split(/\r?\n/).map(s=>JSON.parse(s)).map(r=>[r.page,r]));
  const t=p.undefined.controller;
  assert.ok(!p[0].fault_mask&&!p[0].active&&!p[0].persisted_commissioned&&!t.faults.length&&!t.lamp_enabled);
  assert.ok(p[3].hall_active&&p[3].hall_ready&&!p[3].hall_overflow&&p[10].passes>0&&
    !p[10].moving&&p[10].raw===p[10].centre&&p[10].raw===p[3].phase_count);
  assert.ok(p[2].run_ma_requested===500&&p[2].hold_ma_requested===300&&p[2].microsteps===8);
  assert.ok(p[7].driver_status_ok&&!p[7].otpw_count&&!p[7].ot_latched&&!p[7].communication_latched);
  assert.ok(load('checks.log').includes('261 distinct valid driver samples. Three matched postflight register sets. No active faults.'));
  return {scope:'RD01 mechanical only',assembly:o.assembly,observed_by:o.observed_by,
    acceptance:'Owner excludes independent instrument readings on this assembly. No electrical, thermal or road qualification.',
    lamps_installed:false,lamps_allowed:false,wiring_retained:true,assembled_clearance:true,
    design_commit:g.design_commit,nominal_forward_deg:0,vehicle_yaw_measured_deg:null,
    reference:'Hall window midpoint, clockwise positive viewed from above',clockwise_positive:true,
    turns:turns.length,flow_pairs:flow.length,pulses_per_turn:9680,pinion_teeth_inferred:121*200*8/9680,
    history:{revision:p[12].revision,boot:t.boot,centre:p[10].centre,driver_samples:261,
      requested_run_mA:p[2].run_ma_requested,requested_hold_mA:p[2].hold_ma_requested},
    unmeasured:{forward_errors_deg:null,uncertainty_deg:null,run_phase_rms_A:null,hold_phase_rms_A:null,
      turning_available_Nm:null,holding_available_Nm:null,peak_reaction_Nm:null,motor_peak_C:null,driver_peak_C:null}};
}
const expected=review();
export const reviewed=()=>structuredClone(expected);
export function issues(e){
  return isDeepStrictEqual(e,expected)?[]:['Require this unit’s recorded owner scope and verified physical history'];
}
