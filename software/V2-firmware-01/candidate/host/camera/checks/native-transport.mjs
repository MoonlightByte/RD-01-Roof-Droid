import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import {spawn} from 'node:child_process';
import {ObservationStore,parseCameraFrame} from '../../src/observations.mjs';

const socket=dgram.createSocket('udp4'),packets=[];
let timer;
await new Promise((resolve,reject)=>{socket.once('error',reject);socket.bind(8765,'127.0.0.1',resolve);});
try {
  const received=new Promise((resolve,reject)=>{
    timer=setTimeout(()=>reject(Error(`Timed out after ${packets.length}/12 UDP packets`)),10000);
    socket.on('error',reject);
    socket.on('message',packet=>{packets.push(packet);if(packets.length===12)resolve();});
  });
  let stdout='',stderr='';
  const probe=spawn(process.argv[2],[],{stdio:['ignore','pipe','pipe']});
  probe.stdout.on('data',d=>stdout+=d);probe.stderr.on('data',d=>stderr+=d);
  const completed=new Promise((resolve,reject)=>{
    probe.on('error',reject);probe.on('close',code=>code===0?resolve():reject(Error(`Probe exit ${code}: ${stderr}`)));
  });
  await Promise.all([received,completed]);
  const native=JSON.parse(stdout),frames=packets.map(p=>parseCameraFrame(p,JSON.parse(p).published_mono_ms));
  assert.equal(native.publisher_cases,18);assert.equal(frames.length,12);
  let now=0;const store=new ObservationStore(()=>now),states=[];
  for(let i=0;i<packets.length;i++){now=frames[i].published_mono_ms;store.ingestCamera(packets[i]);states.push(store.snapshot());}
  assert.deepEqual(states[3].camera.counts,{car:1});
  assert.equal(states[4].camera.status,'observing');assert.deepEqual(states[4].camera.counts,{});
  assert.equal(states[5].camera.status,'unavailable');assert.deepEqual(frames[5].detections,[]);
  assert.equal(frames[6].detections.length,1);assert.equal(frames[6].detections[0].w,15/1280);
  assert.equal(frames[7].detections[0].name,'truck"\\??');
  assert.equal(frames[8].detections.length,32);assert.equal(frames[8].detections[0].name.length,64);
  assert.notEqual(frames[10].source,frames[9].source);assert.equal(store.camera.source,frames[11].source);
  now+=1501;assert.equal(store.snapshot().camera.status,'unavailable');assert.equal(store.rejectedCameraPackets,0);
  console.log(JSON.stringify({native_publisher_cases:18,receiver_frames:12,restarts:1,expiry_pass:true,
    maximum_packet_bytes:Math.max(...packets.map(p=>p.length)),hardware_camera_test:false}));
} finally {clearTimeout(timer);socket.close();}
