// Local-only fixture for avc-units.test.mjs: the real camera supervisor with both camera
// programs replaced. The stand-in encoder plays ../../V2-simulator-00/test/fixtures/avc-320x180.h264
// one picture per write, as rpicam-vid does with --flush. No camera, serial or hardware access.
import {writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {supervise} from '../../V2-simulator-00/pi/avc-service.mjs';

if(!process.argv[2])process.exit(0);
const directory=process.argv[2],jpegWorker=join(directory,'jpeg.mjs'),camera=join(directory,'fake-camera');
const fixture=fileURLToPath(new URL('../../V2-simulator-00/test/fixtures/avc-320x180',import.meta.url));
writeFileSync(jpegWorker,`
import {appendFileSync} from 'node:fs';
import {dirname} from 'node:path';
appendFileSync(dirname(process.argv[1])+'/jpeg-starts','x');
setInterval(()=>{},1000);
`);
writeFileSync(camera,`#!/usr/bin/env node
const {readFileSync,writeFileSync}=require('node:fs');
const args=process.argv.slice(2),value=name=>args[args.indexOf(name)+1];
writeFileSync(${JSON.stringify(join(directory,'encoder-args'))},JSON.stringify({args,library:process.env.LD_LIBRARY_PATH}));
if(value('--codec')!=='h264'||value('--intra')!=='20'||!args.includes('--inline')||!args.includes('--flush'))process.exit(2);
const stream=readFileSync(${JSON.stringify(fixture+'.h264')});
const units=JSON.parse(readFileSync(${JSON.stringify(fixture+'.json')})).units;
let at=0,i=0;
process.stdout.on('error',()=>process.exit(0));
const timer=setInterval(()=>{
  if(i===units.length){clearInterval(timer);setTimeout(()=>process.exit(0),${Number(process.env.RD01_FIXTURE_LINGER??5000)});return;}
  process.stdout.write(stream.subarray(at,at+units[i].size));at+=units[i++].size;
},20);
`,{mode:0o700});
readFileSync(fixture+'.h264');
supervise(directory,{camera,jpegWorker});
