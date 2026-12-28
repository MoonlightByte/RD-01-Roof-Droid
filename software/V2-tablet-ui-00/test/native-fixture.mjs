// Isolated emulator only. Synthetic moving colour bars and a fake read-only
// station. No serial, radio, actuator, image files or production credentials.
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2];
if(!dir)process.exit(0);
const frames=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=1280x720:rate=20','-frames:v','20','-threads','1','-f','mjpeg','pipe:1'],{maxBuffer:8e6});
const pics=[];
for(let pos=0;pos<frames.length;){
 const end=frames.indexOf(Buffer.from([255,217]),pos)+2;
 if(end<pos+4)throw Error('bad image');
 pics.push(frames.subarray(pos,end));pos=end;
}
const now=()=>Math.floor(performance.now())+100000;
const seq=()=>Math.floor(now()/50);
const flag=k=>existsSync(join(dir,k));
const server=createServer((req,res)=>{
 const json=x=>{res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(x))};
 if(req.method!=='GET'){console.log('REJECTED write',req.url);res.writeHead(403);return res.end()}
 if(req.url==='/api/info')return json({simulation:false,read_only:true,video:'jpeg-v1',adaptive:true});
 if(req.headers.authorization!=='Bearer '+'lab'.repeat(12)){res.writeHead(401);return res.end()}
 if(flag('offline')){res.writeHead(503);return res.end()}
 if(req.url==='/api/station'){
   const stamp=now(),age=flag('old')?730:35;
   return json({schema:1,simulation:false,mode:{value:'under_way',source:'default'},observations:[],
     generated_mono_ms:stamp,events:[],camera:{fov_deg:66,frame_age_ms:age},
     status:{schema:2,read_only:true,alerts:[],camera:{status:'observing',counts:{person:1}},
       controller:{boot:'1234abcd',reference_valid:true,sensors_valid:true,state:'READY',faults:[],yaw_deg:0,age_ms:10,uptime_ms:stamp,hall_ready:true,temperature_valid:true,temperature_c:24}},
     vision_v1:{published_mono_ms:stamp-age,sequence:seq()+700,detections:[{x:.22,y:.2,w:.2,h:.45,confidence:.92,name:'person'}]},
     car:{link:'not_set_up',found:[]}});
 }
 if(req.url==='/api/snapshot'){
   const n=seq();res.writeHead(200,{'Content-Type':'image/jpeg','X-RD01-Snapshot-Sequence':String(n)});return res.end(pics[n%20]);
 }
 if(req.url!=='/api/video'){res.writeHead(404);return res.end()}
 console.log('open',now(),req.headers['user-agent']?.includes('Android')?'Android':'client');
 res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});res.flushHeaders();
 const timer=setInterval(()=>{
    if(flag('offline'))return res.destroy();
    if(res.writableNeedDrain||flag('stall'))return;
    const n=seq(),pic=pics[n%20],header=Buffer.alloc(12);
    header.writeUInt32BE(pic.length,0);header.writeUInt32BE(n,4);header.writeUInt32BE(now(),8);
    res.write(Buffer.concat([header,pic]));
 },50);
 res.on('close',()=>{clearInterval(timer);console.log('closed',now())});
});
server.listen(18760,'127.0.0.1',()=>console.log('lab ready'));
