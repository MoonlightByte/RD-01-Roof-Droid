import test from 'node:test';
import assert from 'node:assert/strict';
import {observations,Station,CAMERA_FOV_DEG} from '../host/station.mjs';
import {ObservationStore} from '../../V2-firmware-01/candidate/host/src/observations.mjs';

// Boxes are fractions of the frame, as the sealed ObservationStore stores them.
const frame=(detections,at=1000)=>({inference_valid:true,published_mono_ms:at,width:1000,height:500,detections});
const head=yaw=>({reference_valid:true,sensors_valid:true,yaw_deg:yaw});

test('a centred object takes the head bearing; edges take half the field of view',()=>{
  const f=frame([{name:'car',confidence:.9,x:.45,y:.2,w:.1,h:.2},{name:'truck',confidence:.9,x:0,y:0,w:0,h:.1}]);
  const [car,truck]=observations(f,head(180),1100);
  assert.equal(car.bearing_deg,180);assert.equal(truck.bearing_deg,180-CAMERA_FOV_DEG/2);assert.equal(car.age_ms,100);
});
test('no bearing is given while the head is not homed',()=>{
  const [o]=observations(frame([{name:'car',confidence:.9,x:0,y:0,w:.1,h:.1}]),{reference_valid:false,sensors_valid:true,yaw_deg:0},1000);
  assert.equal(o.bearing_deg,null);
});
test('person overlapping a bicycle becomes one possible cyclist; weak and stale detections are dropped',()=>{
  const f=frame([{name:'person',confidence:.9,x:.1,y:.1,w:.08,h:.4},{name:'bicycle',confidence:.8,x:.12,y:.3,w:.12,h:.24},{name:'dog',confidence:.3,x:0,y:0,w:.1,h:.1}]);
  const out=observations(f,head(0),1000);
  assert.deepEqual(out.map(o=>o.name),['possible cyclist']);assert.equal(out[0].confidence,.8);
  assert.deepEqual(observations(f,head(0),3000),[]);
});
test('mode defaults to under way and only accepts the two known values',()=>{
  const station=new Station({store:new ObservationStore(()=>1000),control:null,clock:()=>1000});
  assert.equal(station.report().mode.value,'under_way');assert.equal(station.report().mode.source,'default');
  assert.equal(station.setMode('parked').source,'pilot');assert.throws(()=>station.setMode('flying'));
  assert.equal(station.report().car.fitted,false);
});
