import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ObservationStore} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {parseTelemetry,encodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
import {latestFrame,replaceJSON} from '../host/bench-feed.mjs';
import {Station} from '../host/station.mjs';
import {driverSample} from '../../V2-commission-home-00/host/driver.mjs';

test('a saved drive report requires current telemetry from the same boot',()=>{
  let now=1000;
  const store=new ObservationStore(()=>now);
  const station=new Station({store,clock:()=>now,control:null});
  const saved={boot:'face1234',live:false,standstill:true};
  station.lastDriver=()=>saved;
  assert.equal(station.report().motor,null);
  const c=parseTelemetry(encodeLine(['RV2','T','face1234',1040,0,0,-1,0,0,1,2200,1,1,100,0,0,0]).trim());
  assert.ok(store.ingestController(c));
  assert.deepEqual(station.report().motor,saved);
  now+=751;
  assert.equal(station.report().motor,null);
  assert.ok(store.ingestController({...c,boot:'ac7bda06'}));
  assert.equal(station.report().motor,null);
  station.lastDriver=()=>({...saved,boot:'ac7bda06',live:true});
  assert.equal(station.report().motor,null);
});

test('real-format bench telemetry reaches read-only station without granting a reference',t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-feed-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'frame');
  let now=1500;
  const store=new ObservationStore(()=>now);
  const station=new Station({store,clock:()=>now,control:null});
  station.liveBench=()=>latestFrame(store,path,now);
  const controller=parseTelemetry(encodeLine(['RV2','T','face1234',1040,4,0,-1,0,0,1,2200,1,1,100,0,0,1]).trim());
  controller.sampled_at=1450;
  const position={basis:'vehicle',source:'steps',angle_deg:15,yaw_deg:15,commissioning:true,fresh:true,storage_error:false};
  const frame={controller,position,at:1490,motor:{run_ma:500}};
  replaceJSON(path,frame);
  const r=station.report();
  assert.equal(r.head_position?.yaw_deg,15);
  assert.equal(r.status.controller.state,'PANNING');
  assert.equal(r.status.controller.reference_valid,false);
  assert.equal(r.status.controller.yaw_deg,null);
  assert.equal(r.status.read_only,true);
  assert.equal(r.status.control,null);
  assert.equal(r.motor.run_ma,500);
  assert.equal(station.report().head_position.yaw_deg,15);
  for(const changes of [{reference_valid:true},{boot:'12345678'},{faults:['driver']},{sequence:1}]){
    replaceJSON(path,{...frame,controller:{...controller,...changes}});
    assert.equal(station.report().head_position,null);
  }
  replaceJSON(path,frame);
  now+=501;
  assert.equal(station.report().head_position,null);
});

test('StallGuard raw data requires a moving, fresh, successful StealthChop sample',()=>{
  const cfg={microsteps:8,rsense_milliohm_declared:110,run_ma_requested:500,hold_ma_requested:300,stealthchop:1};
  const f={DRV_STATUS_cached:0x400f0001,driver_status_ok:1,SG_available:1,SG_age_ms:117,SG_RESULT:0,otpw_count:1};
  const read=(partial={},moving=true)=>driverSample(cfg,{...f,...partial},moving,1);
  assert.equal(read().cs,15);assert.equal(read().otpw,true);
  assert.equal(read().sg,0);assert.equal(read({SG_RESULT:208}).sg,208);
  assert.equal(read({},false).sg,null);
  for(const change of [{SG_age_ms:400},{SG_available:0},{driver_status_ok:0},{communication_latched:1},
    {DRV_STATUS_cached:0xc00f0000},{DRV_STATUS_cached:0},{SG_RESULT:1024}])assert.equal(read(change).sg,null);
});
