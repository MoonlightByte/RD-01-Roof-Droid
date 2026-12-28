// A single encoder owns the camera across display and mode changes.
// Raw frames go straight to the helper, never to JS.
import {packet,MAX_UNIT} from './access-units.mjs';
import {ARGS} from '../../V2-firmware-01/candidate/host/camera/snapshots.mjs';

export function continuousArgs(stage=process.env.RD01_VISION_STAGE){
  const args=[...ARGS];
  args[args.indexOf('--framerate')+1]='20';
  args[args.indexOf('--codec')+1]='yuv420';
  // Use a separately installed stage without changing the sealed camera package.
  if(stage){
    args[args.indexOf('--post-process-file')+1]=stage+'/observations.json';
    args.push('--post-process-libs',stage+'/postproc');
  }
  return [...args,'--flush'];
}

// Each capture buffer from the driver contains one complete picture. No
// timer, no guessing picture boundaries from breaks in the pipe.
export class DriverFrames{
  constructor(emit,heartbeat){this.emit=emit;this.heartbeat=heartbeat;this.pending=Buffer.alloc(0);}
  push(chunk){
    let data=this.pending.length?Buffer.concat([this.pending,chunk]):chunk;
    while(data.length>=4){
      const size=data.readUInt32BE(0);
      if(size===0xffffffff&&this.heartbeat){
        this.heartbeat();data=data.subarray(4);continue;
      }
      if(size<4||size>MAX_UNIT)throw Error('Bad encoder header');
      if(data.length<size+4)break;
      this.emit(data.subarray(4,size+4));
      data=data.subarray(size+4);
    }
    this.pending=data;
  }
}

const start=Buffer.from([0,0,1]);
export function keyPicture(picture){
  let sps=false,pps=false;
  for(let i=picture.indexOf(start);i>=0&&i+3<picture.length;i=picture.indexOf(start,i+3)){
    const type=picture[i+3]&31;
    if(type===7)sps=true;
    if(type===8)pps=true;
    if(type===1||type===5)return type===5&&sps&&pps;
  }
  return false;
}

export function startContinuous({helper,camera,child,stop,clock,onFailure,idle=process.env.RD01_IDLE_AVC==='1',direct=process.env.RD01_CAMERA_DMA==='1'}){
  let closing,viewer,sequence=0,waiting=true;
  const args=continuousArgs();
  const env={...process.env,LD_LIBRARY_PATH:'/opt/rd01/camera/lib'};
  // When the camera stage owns the encoder, fd 4 is the only video pipe.
  // Keep rpicam stdout separate from the length-prefixed access units.
  if(direct)args[args.indexOf('--output')+1]='/dev/null';
  const codec=direct
    ?child(camera,args,{stdio:['ignore','ignore','inherit','pipe','pipe'],env})
    :child(helper,[],{stdio:['pipe','pipe','inherit','pipe']});
  const control=codec.stdio?.[3],output=direct?codec.stdio?.[4]:codec.stdout;
  if((!direct&&!codec.stdin)||!output||!control){
    void stop(codec);
    throw Error('No encoder pipes');
  }
  const processes=[codec];
  if(!direct)processes.push(child(camera,args,{stdio:['ignore',codec.stdin,'inherit'],env}));
  let watchdog;
  function close(){
    if(!closing){
      clearTimeout(watchdog);
      closing=Promise.all(processes.map(proc=>stop(proc)));
      viewer?.destroy();
    }
    return closing;
  }
  function failed(){
    if(closing)return;
    console.error('Continuous encoder failed, restarting H.264');
    close().then(onFailure);
  }
  for(const proc of processes)proc.finished.then(failed);
  for(const stream of [codec.stdin,output,control])stream?.on('error',failed);
  watchdog=setTimeout(failed,15000);
  function progress(){
    if(!closing){clearTimeout(watchdog);watchdog=setTimeout(failed,3000);}
  }
  const frames=new DriverFrames(picture=>{
    if(closing)return;
    progress();
    if(!viewer||viewer.destroyed)return;
    if(viewer.writableLength>512*1024){viewer.destroy();return;}
    const key=keyPicture(picture);
    if(waiting&&!key)return;
    waiting=false;
    viewer.write(packet(picture,{sequence:sequence++,key},clock()));
  },idle?()=>{if(!viewer)progress();}:undefined);
  output.on('data',data=>{try{frames.push(data);}catch{failed();}});
  return {close,open(socket,requested){
    if(closing||viewer||requested!==4)return socket.destroy();
    viewer=socket;sequence=0;waiting=true;
    socket.once('close',()=>{
      viewer=null;
      if(idle&&!closing)control.write(Buffer.from([2]));
    });
    control.write(Buffer.from([1])); // IDR on join, no need to wait a full second
  }};
}
