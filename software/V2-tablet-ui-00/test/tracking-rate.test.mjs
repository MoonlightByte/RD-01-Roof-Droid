import test from 'node:test';
import assert from 'node:assert/strict';
import {DeskTracking} from '../host/desk-tracking.mjs';
import {CAMERA_FOV_DEG} from '../public/copilot.mjs';

function feed() {
  const tracker=new DeskTracking();
  let sequence=0;
  return (ms,angle,width=.2)=>tracker.sample({source:'sim',sequence:sequence++,
    published_mono_ms:ms,detections:[{name:'person',confidence:.95,x:.5-width/2+angle/CAMERA_FOV_DEG,
      y:.2,w:width,h:.6}]},0);
}
for(const interval of [50,75,100,200])test('sustained walk, reversal and stop at '+interval+' ms',()=>{
  for(const sign of [1,-1]){
    const add=feed();
    let result;
    for(let t=0;t<=1000;t+=interval)result=add(t,sign*t*.012);
    assert.ok(result.walking);
    assert.equal(Math.sign(result.speed),sign);
    assert.equal(add(1000+interval,sign*11).speed,0);
    assert.equal(add(1000+interval*2,sign*11).walking,false);
  }
});
test('20 Hz shoulder jitter, paused frames, jumps and camera dropouts cannot accumulate lead',()=>{
  const add=feed();
  for(let i=0;i<100;i++)assert.ok(!add(i*50,(i%2?1:-1)*.7,.58)?.walking);
  assert.equal(add(5000,7).speed,0);
  assert.equal(add(6250,10),undefined);
  assert.equal(add(6300,10),undefined);
  assert.equal(add(6350,10).speed,0);
});

test('two stationary people across zero stay framed as the camera rotates and detections reorder',()=>{
  const tracker=new DeskTracking();
  for(let i=0;i<180;i++){
    const yaw=6*Math.sin(i/23),at=i*50;
    const detections=(i%2?[-12,12]:[12,-12]).map(person=>({
      name:'person',confidence:.9,x:.45+(person-yaw)/CAMERA_FOV_DEG,y:.2,w:.1,h:.55
    }));
    const focus=tracker.sample({source:'sim',sequence:i,published_mono_ms:at,detections},(yaw+360)%360);
    if(i<2)continue;
    assert.equal(focus.count,2);
    assert.equal(focus.walking,false);
    assert.ok(Math.abs(focus.bearing)<.001);
    assert.equal(tracker.aim(at,yaw,null),undefined);
  }
});
test('a walk across zero survives uneven publication times, but cannot issue a stale follow',()=>{
  const tracker=new DeskTracking();
  let at=0,focus;
  for(let i=0;i<35;i++){
    at+=[23,52,86,39][i%4];
    const angle=at*.008-8;
    focus=tracker.sample({source:'sim',sequence:i,published_mono_ms:at,detections:[
      {name:'person',confidence:.95,x:.4+(angle+4)/CAMERA_FOV_DEG,y:.15,w:.2,h:.65}
    ]},356);
  }
  assert.ok(focus.walking&&focus.speed>0);
  assert.notEqual(tracker.aim(at+460,356,null)?.kind,'follow');
});
