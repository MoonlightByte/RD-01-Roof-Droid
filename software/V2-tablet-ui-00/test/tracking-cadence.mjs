// Offline observations only. No serial port, hardware service, network or control lease.
import {DeskTracking} from '../host/desk-tracking.mjs';
import {CAMERA_FOV_DEG} from '../public/copilot.mjs';
import assert from 'node:assert/strict';
for(const interval of [50,75,100,200]){
  for(const rate of [0,8,12,20]){
    const tracker=new DeskTracking();
    let walking=0,lead=0,valid=0;
    for(let i=0;i<=1600/interval;i++){
      const at=i*interval,angle=rate*(at-800)/1000;
      const frame={source:'synthetic',sequence:i,published_mono_ms:at,detections:[
        {name:'person',confidence:.94,x:.40+angle/CAMERA_FOV_DEG,y:.18,w:.2,h:.65}
      ]};
      const target=tracker.sample(frame,0);
      if(!target||at<800)continue;
      valid++;
      if(target.walking)walking++;
      const aim=tracker.aim(at,0,null);
      if(aim&&aim.kind==='follow')lead++;
    }
    assert.ok(valid>0);
    if(!rate)assert.equal(lead,0);
    console.log(JSON.stringify({interval,rate,walking,valid,simulatedFollowRequests:lead}));
  }
}
