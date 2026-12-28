// With RD01_AVC_ENCODER, keep the camera, AI and AVC encoder running.
// Without it, the bench-only comparison restarts the camera between sessions.
// The first line on the socket chooses the form: "4" is fragmented MP4 through FFmpeg
// for the WebView player; "au 4" is framed access units for the native tablet viewer,
// straight from the encoder with no FFmpeg (see access-units.mjs).
import {startContinuous} from './continuous.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {unlinkSync,mkdirSync,accessSync,constants} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {CAMERA,ARGS} from '../../V2-firmware-01/candidate/host/camera/snapshots.mjs';
import {AccessUnits,packet} from './access-units.mjs';
export const remux=['-hide_banner','-loglevel','error','-probesize','32768','-analyzeduration','0',
  '-fflags','+genpts','-f','h264','-framerate','20','-i','pipe:0','-an','-c:v','copy',
  '-movflags','empty_moov+default_base_moof+frag_every_frame+skip_trailer','-flush_packets','1','-f','mp4','pipe:1'];
export function avcArgs(rate,intra=10){
  if(![2,4,6].includes(rate))throw Error('Bad trial rate');
  const args=[...ARGS];
  args[args.indexOf('--framerate')+1]='20';
  args[args.indexOf('--codec')+1]='h264';
  return [...args,'--profile','baseline','--level','4','--bitrate',String(rate*1000000),
    '--inline','--intra',String(intra),'--flush'];
}
// One key picture a second: a native receiver that lost pictures resumes there.
export const unitArgs=rate=>avcArgs(rate,20);
const monotonicMs=()=>Number(process.hrtime.bigint()/1000000n);
const BACKLOG=2*1024*1024;   // the station stopped reading: end the session, as the MP4 relay does

function child(command,args,options){
  const proc=spawn(command,args,options);
  proc.finished=new Promise(resolve=>proc.once('close',resolve));
  proc.on('error',e=>console.error('Camera child:',e.message));
  return proc;
}
async function stop(proc){
  if(!proc)return;
  if(proc.exitCode===null&&!proc.signalCode)proc.kill('SIGTERM');
  const timer=setTimeout(()=>proc.kill('SIGKILL'),2200);
  await proc.finished;clearTimeout(timer);
}
export function supervise(directory,{camera=CAMERA,jpegWorker=fileURLToPath(new URL('camera.mjs',import.meta.url))}={}){
  // A mismatched monitor cannot accidentally start the old camera-restart trial.
  const helper=process.env.RD01_AVC_ENCODER;
  const path=join(directory,helper?'avc-live.sock':'avc.sock');
  mkdirSync(directory,{recursive:true});
  try{unlinkSync(path);}catch(e){if(e.code!=='ENOENT')throw e;}
  let jpeg,owner,closing=false,active;
  function normal(){
    if(closing||jpeg||owner)return;
    const proc=jpeg=child(process.execPath,[jpegWorker],
      {stdio:'inherit',env:{...process.env,RD01_AVC_TRIAL:'0'}});
    proc.finished.then(()=>{if(jpeg===proc){jpeg=null;setTimeout(normal,2000).unref();}});
  }
  async function trial(socket,rate,units){
    owner=socket;
    let encoder,mux,framer;
    const done=new Promise(resolve=>socket.once('close',resolve));
    try{
      await stop(jpeg);
      if(socket.destroyed||closing)return;
      const env={...process.env,LD_LIBRARY_PATH:'/opt/rd01/camera/lib'};
      if(units){
        framer=new AccessUnits((unit,meta)=>{
          if(socket.destroyed)return;
          if(socket.writableLength>BACKLOG){socket.destroy();return;}
          socket.write(packet(unit,meta,monotonicMs()));
        });
        encoder=child(camera,unitArgs(rate),{stdio:['ignore','pipe','inherit'],env});
        encoder.stdout.on('error',()=>socket.destroy());
        encoder.stdout.on('data',chunk=>framer.push(chunk));
        await Promise.race([done,encoder.finished]);
        if(framer.stats.truncated||framer.stats.oversize)
          console.error('AVC units:',JSON.stringify(framer.stats));
      }else{
        mux=child('ffmpeg',remux,{stdio:['pipe','pipe','inherit']});
        encoder=child(camera,avcArgs(rate),{stdio:['ignore','pipe','inherit'],env});
        mux.stdin.on('error',()=>socket.destroy());
        encoder.stdout.on('error',()=>socket.destroy());
        mux.stdout.on('error',()=>socket.destroy());
        encoder.stdout.pipe(mux.stdin);
        mux.stdout.pipe(socket);
        await Promise.race([done,encoder.finished,mux.finished]);
      }
    }finally{
      framer?.close();
      socket.destroy();
      await Promise.all([stop(encoder),stop(mux)]);
      owner=null;normal();
    }
  }
  let live;
  const server=createServer(socket=>{
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(12000,()=>socket.destroy());
    socket.once('data',buf=>{
      const request=/^(au )?([246])$/.exec(buf.toString('latin1'));
      if(!request||owner||closing)return socket.destroy();
      if(helper){
        if(!live||!request[1])return socket.destroy();
        return live.open(socket,Number(request[2]));
      }
      active=trial(socket,Number(request[2]),!!request[1]).catch(e=>console.error('AVC trial:',e.message));
    });
  });
  server.listen(path,()=>{
    if(!helper)return normal();
    try{
      accessSync(helper,constants.X_OK);
      live=startContinuous({helper,camera,child,stop,clock:monotonicMs,onFailure:failed});
    }catch(e){
      console.error('Hardware encoder unavailable:',e.message);
      failed();
    }
  });
  function failed(){
    if(closing)return;
    process.exitCode=1;
    void shutdown(); // rd01-camera.service restarts this worker with the same profile
  }
  async function shutdown(){
    if(closing)return;
    closing=true;server.close();owner?.destroy();
    await Promise.all([stop(jpeg),active,live?.close()]);
  }
  process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
}
