import {spawn} from 'node:child_process';
import {mkdir,writeFile,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
export const CAMERA='/opt/rd01/camera/bin/rpicam-vid';
export const ARGS=['--nopreview','--timeout','0','--width','1280','--height','720','--framerate','1','--codec','mjpeg','--output','-','--post-process-file','/opt/rd01/camera/share/rpi-camera-assets/rd01-observations.json'];
const LIMIT=4*1024*1024;
// Marker-aware scan: APP segments can contain nested JPEG thumbnails, so a plain
// first-FFD9 search would truncate valid images. No image decoder/hardware is faked.
function frameEnd(b){let p=2,scan=false,haveFrame=false,haveScan=false;while(p<b.length){if(scan){const at=b.indexOf(255,p);if(at<0)return null;if(at+1>=b.length)return null;const m=b[at+1];if(m===0||m>=208&&m<=215){p=at+2;continue;}if(m===255){p=at+1;continue;}p=at;scan=false;}
 if(b[p]!==255)return -1;while(p<b.length&&b[p]===255)p++;if(p>=b.length)return null;const m=b[p++];if(m===217)return haveFrame&&haveScan?p:-1;if(m===216||m===0)return -1;if(m===1||m>=208&&m<=215)continue;if(p+2>b.length)return null;const len=b.readUInt16BE(p);if(len<2)return -1;if(p+len>b.length)return null;if(m>=192&&m<=207&&![196,200,204].includes(m)){if(len<8||b.readUInt16BE(p+3)<16||b.readUInt16BE(p+5)<16)return -1;haveFrame=true;}p+=len;if(m===218){scan=true;haveScan=true;}
 }return null;}
export class JpegFrames{constructor(onFrame){this.data=Buffer.alloc(0);this.onFrame=onFrame;this.rejected=0;}push(chunk){if(!Buffer.isBuffer(chunk))chunk=Buffer.from(chunk);this.data=Buffer.concat([this.data,chunk]);if(this.data.length>LIMIT){this.data=Buffer.alloc(0);this.rejected++;return;}for(let budget=0;budget<32;budget++){const start=this.data.indexOf(Buffer.from([255,216]));if(start<0){this.data=this.data.subarray(Math.max(0,this.data.length-1));return;}if(start)this.data=this.data.subarray(start);const end=frameEnd(this.data);if(end===null)return;if(end<0){this.rejected++;this.data=this.data.subarray(2);continue;}this.onFrame(Buffer.from(this.data.subarray(0,end)));this.data=this.data.subarray(end);}}}
export async function run({spawnCamera=spawn,directory='/run/rd01-camera',clock=()=>Number(process.hrtime.bigint()/1000000n)}={}){
 await mkdir(directory,{recursive:true});let sequence=0,chain=Promise.resolve(),writing=false;let child;
 const parser=new JpegFrames(data=>{const now=clock();if(writing)return;writing=true;const meta={schema:1,sequence:sequence++,published_mono_ms:now,sha256:createHash('sha256').update(data).digest('hex')};chain=chain.then(async()=>{await writeFile(directory+'/latest.part',data,{mode:0o640});await rename(directory+'/latest.part',directory+'/latest.jpg');await writeFile(directory+'/snapshot.part',JSON.stringify(meta),{mode:0o640});await rename(directory+'/snapshot.part',directory+'/snapshot.json');}).catch(()=>{child?.kill('SIGTERM');process.exitCode=1;}).finally(()=>{writing=false;});});
 child=spawnCamera(CAMERA,ARGS,{stdio:['ignore','pipe','inherit'],env:{...process.env,LD_LIBRARY_PATH:'/opt/rd01/camera/lib'}});child.stdout.on('data',b=>parser.push(b));
 const stop=()=>child.kill('SIGTERM');process.once('SIGINT',stop);process.once('SIGTERM',stop);
 return new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);chain.then(()=>code===0?resolve():reject(Error('Camera process exited '+code)));});});
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run().catch(e=>{console.error(e.message);process.exitCode=1;});
