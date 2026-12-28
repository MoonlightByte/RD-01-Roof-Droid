// Bench station for the native H.264 viewer. Local only: the real supervisor, relay and paired
// HTTP server, with both camera programs replaced. No camera, serial or hardware access.
//
//   node avc-bench.mjs WORK_DIR H264_BASE JPEG_DIR [PORT]
//
// H264_BASE is the path of a stream made by droid/V2-avc-viewer-00/tools/make-fixture.py without
// its extension (BASE.h264 and BASE.json); it is played in a loop at its own rate. JPEG_DIR holds
// the pictures the stand-in JPEG worker publishes (tools/make-jpegs.py). Needs Unix sockets
// (Linux or WSL). Prints one line: the address and a pairing token made for this run only.
//   SIGUSR1: parked (H.264 offered)     SIGUSR2: under way (H.264 refused, sessions ended)
//   RD01_BENCH_JPEG_MS: milliseconds between JPEG pictures (50)
import {once} from 'node:events';
import {writeFileSync,readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {supervise} from '../../V2-simulator-00/pi/avc-service.mjs';
import {makeMonitor} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';

const [directory,base,jpegs,port='18760']=process.argv.slice(2);
if(!directory||!base||!jpegs){console.error('usage: node avc-bench.mjs WORK_DIR H264_BASE JPEG_DIR [PORT]');process.exit(2);}
mkdirSync(directory,{recursive:true});
const stream=resolve(base+'.h264'),index=resolve(base+'.json'),pictures=resolve(jpegs);
const meta=JSON.parse(readFileSync(index));readFileSync(stream);
if(!readdirSync(pictures).some(f=>f.endsWith('.jpg')))throw Error('No JPEG pictures in '+pictures);
const jpegWorker=join(directory,'jpeg.mjs'),camera=join(directory,'fake-camera');
writeFileSync(jpegWorker,`
import {readFileSync,writeFileSync,renameSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
const d=dirname(process.argv[1]),from=${JSON.stringify(pictures)};
const frames=readdirSync(from).filter(f=>f.endsWith('.jpg')).sort().map(f=>{
  const data=readFileSync(join(from,f));return {data,sha256:createHash('sha256').update(data).digest('hex')};});
let sequence=0;
setInterval(()=>{
  const f=frames[sequence%frames.length];
  writeFileSync(d+'/next.jpg',f.data);renameSync(d+'/next.jpg',d+'/latest.jpg');
  writeFileSync(d+'/seq',JSON.stringify({schema:1,sequence:++sequence,published_mono_ms:Number(process.hrtime.bigint()/1000000n),sha256:f.sha256}));
  renameSync(d+'/seq',d+'/snapshot.json');
},${Number(process.env.RD01_BENCH_JPEG_MS??50)});
`);
writeFileSync(camera,`#!/usr/bin/env node
const {readFileSync}=require('node:fs');
const args=process.argv.slice(2);
if(args[args.indexOf('--codec')+1]!=='h264'){console.error('stand-in encoder: h264 only');process.exit(2);}
const stream=readFileSync(${JSON.stringify(stream)}),units=${JSON.stringify(meta.units.map(u=>u.size))};
let at=0,i=0;
process.stdout.on('error',()=>process.exit(0));
// A real encoder needs a moment before its first picture.
setTimeout(()=>setInterval(()=>{
  if(i===units.length)at=i=0;                       // every loop begins at a key picture
  process.stdout.write(stream.subarray(at,at+units[i]));at+=units[i++];
},${Math.round(1000/meta.fps)}),${Number(process.env.RD01_BENCH_ENCODER_START??800)});
`,{mode:0o700});
process.env.RD01_AVC_TRIAL=process.env.RD01_AVC_TRIAL??'1';
const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
station.setMode('parked');
supervise(directory,{camera,jpegWorker});
const token=randomBytes(24).toString('hex');
const server=makeMonitor({store,station,token,directory});
server.listen(Number(port),'0.0.0.0');
await once(server,'listening');
process.on('SIGUSR1',()=>{station.setMode('parked');console.log('parked');});
process.on('SIGUSR2',()=>{station.setMode('under_way');console.log('under way');});
for(const s of ['SIGTERM','SIGINT'])process.once(s,()=>{server.close();server.closeAllConnections();process.exit(0);});
console.log('http://127.0.0.1:'+server.address().port+' token='+token);
