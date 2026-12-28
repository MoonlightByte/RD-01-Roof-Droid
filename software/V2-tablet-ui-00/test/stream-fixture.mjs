// Local-only fixture. Both camera programs are replaced. There is no serial or hardware access.
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {supervise} from '../../V2-simulator-00/pi/avc-service.mjs';
import {makeMonitor} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';

if(!process.argv[2])process.exit(0);
const directory=process.argv[2],jpegWorker=join(directory,'jpeg.mjs'),camera=join(directory,'fake-camera');
process.env.RD01_AVC_TRIAL='1';process.env.RD01_DYNAMIC_JPEG='1';
const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
station.setMode('parked');
execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=1280x720:rate=20','-frames:v','1','-threads','1',join(directory,'image.jpg')]);
writeFileSync(jpegWorker,`
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname} from 'node:path';
const d=dirname(process.argv[1]);
const frame=readFileSync(d+'/image.jpg'),sha256=createHash('sha256').update(frame).digest('hex');
writeFileSync(d+'/latest.jpg',frame);
let sequence=0;
setInterval(()=>{
 writeFileSync(d+'/seq',JSON.stringify({schema:1,sequence:++sequence,published_mono_ms:Number(process.hrtime.bigint()/1000000n),sha256}));
 renameSync(d+'/seq',d+'/snapshot.json');
},50);
`);
writeFileSync(camera,`#!/bin/bash
set -eu
while [[ "$1" != --bitrate ]]; do shift; done
rate=$2
# The low-rate case intentionally ends after 3 seconds to exercise automatic fallback.
duration=30
RD01_BENCH_LONG=${process.env.RD01_BENCH_LONG==="1"?1:0}
if [[ "$rate" == 2000000 && "$RD01_BENCH_LONG" != 1 ]]; then duration=3; fi
exec ffmpeg -hide_banner -loglevel error -re -f lavfi -i testsrc2=size=1280x720:rate=20 -t "$duration" -c:v libx264 -profile:v baseline -level 4 -g 10 -b:v "$rate" -preset ultrafast -tune zerolatency -threads 2 -f h264 pipe:1
`,{mode:0o700});
supervise(directory,{camera,jpegWorker});
const token=randomBytes(24).toString('hex');
const server=makeMonitor({store,station,token,directory});
server.listen(0,'127.0.0.1');
await once(server,'listening');
process.once('SIGTERM',()=>{server.close();server.closeAllConnections();});
console.log('http://127.0.0.1:'+server.address().port+'/station#token='+token);
