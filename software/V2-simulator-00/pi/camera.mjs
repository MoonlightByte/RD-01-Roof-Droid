// Runs the project's camera wrapper (unchanged, from the sealed V2-firmware-01 packet) as the Pi's
// ordinary user, writing pictures to RD01_CAMERA_DIR instead of the root-owned /run/rd01-camera.
// The camera program itself (/opt/rd01/camera) is built with ../../V2-camera-01.
// RD01_CAMERA_FPS replaces the sealed rate (1 frame a second) without editing the sealed file;
// see ../../V2-camera-01/README.md for why 5 was chosen.
import {spawn} from 'node:child_process';
import {run} from '../../V2-firmware-01/candidate/host/camera/snapshots.mjs';
const directory=process.env.RD01_CAMERA_DIR,fps=process.env.RD01_CAMERA_FPS;
if(!directory)throw Error('Set RD01_CAMERA_DIR');
if(fps!==undefined&&!/^([1-9]|1[0-9]|2[0-5])$/.test(fps))throw Error('RD01_CAMERA_FPS must be 1 to 25');
const spawnCamera=(command,args,options)=>{
  if(fps===undefined)return spawn(command,args,options);
  const at=args.indexOf('--framerate');if(at<0)throw Error('Sealed camera arguments changed: no --framerate');
  return spawn(command,args.map((a,i)=>i===at+1?fps:a),options);
};
if(process.env.RD01_AVC_TRIAL==='1'){
  const {supervise}=await import('./avc-service.mjs');
  supervise(directory);
}else run({directory,spawnCamera}).catch(e=>{console.error(e.message);process.exitCode=1;});
