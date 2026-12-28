import http from 'node:http';
import dgram from 'node:dgram';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { ObservationStore, monotonicMs } from './observations.mjs';
import { LineDecoder, parseTelemetry } from './serial-protocol.mjs';
import { ControllerClock } from './controller-clock.mjs';
import {OperatorControl,ControlError} from './operator-control.mjs';
import {SerialWriter} from './serial-writer.mjs';
import {readSnapshot} from './snapshots.mjs';

const publicDir=resolve(dirname(fileURLToPath(import.meta.url)),'../public');
export function makeServer({store,demo=false,token,control=null,snapshotReader=readSnapshot,allowedHosts=['127.0.0.1','localhost','rd01.local','10.42.0.1']}) {
  if(!demo && (typeof token!=='string'||token.length<32))throw Error('RD01_TOKEN must contain at least 32 characters');
  const digest=s=>createHash('sha256').update(s).digest();
  const secret=digest(token??'demo');
  return http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const hostHeader=req.headers.host??'';
      const validHost=/^([a-zA-Z0-9.-]+)(:[0-9]{1,5})?$/.exec(hostHeader);
      const host=validHost?.[1].toLowerCase();
      if(!host||!allowedHosts.includes(host)){res.writeHead(403);res.end('Host rejected');return;}
      const path=new URL(req.url,'http://'+req.headers.host).pathname;
      const authorised=()=>demo||(typeof req.headers.authorization==='string'&&req.headers.authorization.startsWith('Bearer ')&&timingSafeEqual(secret,digest(req.headers.authorization.slice(7))));
      const json=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
      if(path.startsWith('/api/control/')) {
        if(req.method!=='POST'){res.writeHead(405,{'Allow':'POST'});res.end();return;}
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        if(demo||!control){json(403,{error:'Motion controls unavailable in this service'});return;}
        if(req.headers.origin!=='http://'+hostHeader || (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')){json(403,{error:'Same-origin request required'});return;}
        if(req.headers['content-type']?.split(';')[0].trim()!=='application/json'){json(415,{error:'JSON required'});return;}
        const chunks=[];let length=0;
        req.setTimeout(1000,()=>req.destroy());
        for await(const chunk of req){length+=chunk.length;if(length>1024){json(413,{error:'Request too large'});return;}chunks.push(chunk);}
        let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{json(400,{error:'Invalid JSON'});return;}
        if(!body||typeof body!=='object'||Array.isArray(body)){json(400,{error:'JSON object required'});return;}
        const routes={acquire:[['motion_enabled'],()=>control.acquire({motion_enabled:body.motion_enabled})],renew:[['lease'],()=>control.renew(body.lease)],release:[['lease'],()=>control.release(body.lease)],command:[['lease','request_id','action','argument_mdeg'],()=>control.command(body)]};
        const name=path.slice('/api/control/'.length),route=Object.hasOwn(routes,name)?routes[name]:null;
        if(!route||Object.keys(body).some(k=>!route[0].includes(k))){json(400,{error:'Unknown route or field'});return;}
        json(path.endsWith('/command')?202:200,route[1]());return;
      }
      if(req.method!=='GET'){res.writeHead(405,{'Allow':'GET'});res.end();return;}
      if(path==='/api/info'){
        json(200,{demo,read_only:demo||!control,protocol:'RV2',generation:'v2',snapshot_hz:1});return;
      }
      if(path==='/api/snapshot'){
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        try{const image=await snapshotReader();res.writeHead(200,{'Content-Type':'image/jpeg','X-RD01-Snapshot-Sequence':String(image.sequence)});res.end(image.data);}catch{json(503,{error:'Fresh snapshot unavailable'});}return;
      }
      if(path==='/api/status'){
        if(!authorised()){res.writeHead(401);res.end('Pairing token required');return;}
        json(200,{...store.snapshot(),demo,read_only:demo||!control,control:control?.snapshot()??null});return;
      }
      const files={'/':['index.html','text/html; charset=utf-8'],'/station':['index.html','text/html; charset=utf-8'],'/app.mjs':['app.mjs','text/javascript'],'/style.css':['style.css','text/css']};
      if(!Object.hasOwn(files,path)){res.writeHead(404);res.end('Not found');return;}
      const [file,type]=files[path];const data=await readFile(resolve(publicDir,file));
      res.writeHead(200,{'Content-Type':type});res.end(data);
    }catch(e){if(!res.headersSent){res.writeHead(e instanceof ControlError?e.status:500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e instanceof ControlError?e.message:'Request failed'}));}}
  });
}

export async function main() {
  const demo=process.argv.includes('--demo');
  const store=new ObservationStore();
  const control=demo?null:new OperatorControl({store});
  const server=makeServer({store,demo,token:process.env.RD01_TOKEN,control});
  const host=demo?'127.0.0.1':(process.env.RD01_HOST??'127.0.0.1');
  const port=Number(process.env.RD01_PORT??8760);
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid port');
  const resources=[];
  if(demo){
    let seq=0;const boot='demo0001';
    const timer=setInterval(()=>{
      const n=monotonicMs();
      store.ingestCamera(Buffer.from(JSON.stringify({schema:1,source:'DEMO_CAMERA',sequence:seq,
        published_mono_ms:n,width:1280,height:720,inference_valid:true,
        detections:[{name:'car',confidence:.89,x:710,y:260,w:270,h:220}]})));
      store.ingestController({schema:2,boot:'d0000001',sequence:seq++,uptime_ms:n,state:'UNHOMED',yaw_deg:null,reference_valid:false,hall_active:false,hall_ready:true,temperature_c:28.2,temperature_valid:true,onchip_temperature:true,sensors_valid:true,last_command_seq:0,lamp_enabled:false,reference_warning:false,faults:[]});
    },200);resources.push(()=>clearInterval(timer));
  }else{
    const udp=dgram.createSocket('udp4');
    udp.on('message',(packet,rinfo)=>{if(rinfo.address==='127.0.0.1')store.ingestCamera(packet);});
    udp.on('error',e=>console.error('Camera input error:',e.code??e.message));
    udp.bind(8765,'127.0.0.1');resources.push(()=>udp.close());
    const serialPath=process.env.RD01_SERIAL??'/dev/serial0';
    let stream=null,retry=null,probeTimer=null,closed=false;
    const controlTimer=setInterval(()=>control.tick(),50);resources.push(()=>clearInterval(controlTimer));
    const connect=()=>{
      if(closed)return;
      const controllerClock=new ControllerClock(monotonicMs);
      const lines=new LineDecoder(line=>{
        if(controllerClock.reply(line))return;
        if(control.acknowledgement(line))return;
        try{const data=parseTelemetry(line),at=controllerClock.sampledAt(data);
          if(at!==null&&store.ingestController(data,at))control.telemetry(data);
        }catch{/* noise cannot update state */}
      });
      stream=createReadStream(serialPath,{highWaterMark:1024,flags:'r+'});
      const input=stream;
      let writer=null;
      stream.on('open',fd=>{
        writer=new SerialWriter(fd,{onError:()=>input.destroy()});control.attach((line,expires)=>writer.send(line,expires),controllerClock);
        const probe=()=>writer.send(controllerClock.probe()).catch(()=>input.destroy());
        probe();probeTimer=setInterval(probe,500);

      });
      stream.on('data',chunk=>lines.push(chunk));
      stream.on('error',e=>console.error('Controller serial input:',e.code??e.message));
      stream.on('close',()=>{writer?.close();control.detach();clearInterval(probeTimer);if(!closed)retry=setTimeout(connect,2000);});
    };connect();resources.push(()=>{closed=true;clearTimeout(retry);clearInterval(probeTimer);stream?.destroy();});
  }
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});}
  catch(e){for(const close of resources)close();throw e;}
  console.log(`RD01 ${demo?'SIMULATED bench demo':'live telemetry'} at http://${host}:${port}`);
  const stop=()=>{control?.revoke('Service shutting down');for(const close of resources)close();server.close(()=>process.exit(0));};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
