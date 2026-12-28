// Bench station for the pushed detection boxes. Local only: the real paired HTTP server and the
// real observation store, with the camera replaced by a looped H.264 test clip and made-up
// detections. No camera, serial or hardware access.
//
//   node boxes-bench.mjs EMPTY_WORK_DIR [PORT]
//
// Prints one line: the address and a pairing token made for this run only.
//   SIGUSR1: nothing in view / a person and a car in view (starts in view)
//   SIGUSR2: the camera program stops sending results / starts again
//   SIGHUP:  the station drops every connection and answers nothing / answers again
//            (the port stays open: adb's reverse tunnel stalls on a port nobody listens on)
//   RD01_BENCH_RESULT_MS: milliseconds between camera results (100)
import {once} from 'node:events';
import {readFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:net';
import {packet} from '../../V2-simulator-00/pi/access-units.mjs';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {makeMonitor} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';

const [directory,port='18761']=process.argv.slice(2);
if(!directory)throw Error('usage: node boxes-bench.mjs EMPTY_WORK_DIR [PORT]');
mkdirSync(directory,{recursive:true});
const fixture=name=>readFileSync(new URL('../../V2-simulator-00/test/fixtures/avc-320x180.'+name,import.meta.url));
const clip=fixture('h264'),{units,fps}=JSON.parse(fixture('json'));
process.env.RD01_AVC_TRIAL='1';
process.env.RD01_AVC_ENCODER='fixture';
const source=createServer(socket=>{
  socket.on('error',()=>socket.destroy());
  socket.once('data',command=>{
    if(command.toString()!=='au 4')return socket.destroy();
    let n=0,offset=0;
    const timer=setInterval(()=>{
      if(socket.writableLength>512*1024)return socket.destroy();
      const {size,key}=units[n%units.length];
      socket.write(packet(clip.subarray(offset,offset+size),{sequence:n++,key},monotonicMs()));
      offset=(offset+size)%clip.length;
    },1000/fps);
    socket.once('close',()=>clearInterval(timer));
  });
});
source.listen(join(directory,'avc-live.sock'));
await once(source,'listening');

const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
station.setMode('parked');
const token=randomBytes(24).toString('hex');
const server=makeMonitor({store,station,token,directory});
let away=false;
server.on('connection',socket=>{if(away)socket.destroy();});
server.listen(Number(port),'127.0.0.1');
await once(server,'listening');

// A person walking across the picture and back in eight seconds, and a parked car.
let sequence=0,inView=true,sending=true;
const started=monotonicMs();
setInterval(()=>{
  if(!sending)return;
  const t=(monotonicMs()-started)/8000%1,x=Math.round(60+900*(t<.5?t*2:2-t*2));
  store.ingestCamera(Buffer.from(JSON.stringify({schema:1,source:'bench-1',sequence:++sequence,published_mono_ms:monotonicMs(),
    width:1280,height:720,inference_valid:true,
    detections:inView?[{name:'person',confidence:.9,x,y:150,w:230,h:440},{name:'car',confidence:.8,x:820,y:330,w:400,h:250}]:[]})));
},Number(process.env.RD01_BENCH_RESULT_MS??100));
process.on('SIGUSR1',()=>{inView=!inView;console.log(inView?'in view':'nothing in view');});
process.on('SIGUSR2',()=>{sending=!sending;console.log(sending?'results':'no results');});
process.on('SIGHUP',()=>{away=!away;if(away)server.closeAllConnections();console.log(away?'away':'back');});
for(const s of ['SIGTERM','SIGINT'])process.once(s,()=>{server.close();server.closeAllConnections();process.exit(0);});
console.log('http://127.0.0.1:'+server.address().port+' token='+token);
