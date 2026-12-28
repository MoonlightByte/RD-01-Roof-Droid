// RD01 simulator web server.
//   /sim/      workspace: the tablet page next to the virtual bench
//   /station   the tablet page alone (V2-tablet-ui-00/public)
//   /api/*     the project's real host API (makeServer from V2-firmware-01, unmodified) plus
//              the read-only /api/station report from V2-tablet-ui-00/host/station.mjs
//   /sim/state, /sim/action   simulator-only inspection and fault injection
// Everything served here is SIMULATED. No hardware is opened or contacted.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Station,makeStationServer} from '../../V2-tablet-ui-00/host/station.mjs';
import {CarLink} from '../../V2-tablet-ui-00/host/carlink.mjs';
import {SimCar} from './car-sim.mjs';
import dgram from 'node:dgram';
import {readSnapshot} from '../../V2-firmware-01/candidate/host/src/snapshots.mjs';
import {bluetooth as realBluetooth,makeDongle} from '../../V2-tablet-ui-00/host/bluez.mjs';
import {World,paths} from './world.mjs';
import {commission} from './commission-sim.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const webDir=resolve(here,'../web');
const CSP="default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";
const BENCH={'/sim/':['index.html','text/html; charset=utf-8'],'/sim/bench.mjs':['bench.mjs','text/javascript'],'/sim/bench.css':['bench.css','text/css']};

// The sealed camera wrapper replaces latest.jpg before snapshot.json, so a read can land between the
// two and fail the hash check. At 1 frame a second that is rare; at 5 it hit about half the reads on
// the Pi 3. A failed read is simply tried again a few times.
// On the Pi 3 the emulated Pico can also hold up this process long enough for both files to change
// mid-read, so the last good picture is served again if it is under a second old.
let lastPicture=null;
async function readFreshPicture(directory){
  for(let attempt=1;;attempt++){
    try{const p=await readSnapshot({directory});lastPicture={...p,at:performance.now()};return p;}
    catch(e){
      if(attempt<4){await new Promise(r=>setTimeout(r,30));continue;}
      if(lastPicture&&performance.now()-lastPicture.at<1000)return lastPicture;
      throw e;
    }
  }
}

export function startSimulator({port=8760,host='127.0.0.1',persist=true,realCar=false,realCamera=null}={}){
  const world=new World({persist});
  // The pairing token is kept beside the virtual droid's state so a paired tablet still works after a restart.
  const tokenFile=resolve(dirname(paths.state),'token');
  let token=persist&&existsSync(tokenFile)?readFileSync(tokenFile,'utf8').trim():'';
  if(!/^[0-9a-f]{48}$/.test(token)){token=randomBytes(24).toString('hex');if(persist){mkdirSync(dirname(tokenFile),{recursive:true});writeFileSync(tokenFile,token,{mode:0o600});}}
  const firmwareSha=createHash('sha256').update(readFileSync(paths.uf2)).digest('hex');
  // The simulated host reports no computer readings of its own: this laptop is not the droid's computer.
  // Simulated car and dongle. The pairing is remembered next to the virtual droid's state.
  const car=new SimCar(world.host.now),pairFile=resolve(dirname(paths.state),'car-link.json');
  let savedPair=null;if(persist&&existsSync(pairFile))try{savedPair=JSON.parse(readFileSync(pairFile,'utf8')).paired??null;}catch{savedPair=null;}
  car.bonded=Boolean(savedPair);
  // realCar: the droid stays simulated but the car link uses this computer's real Bluetooth and a real dongle.
  const radio=realCar?{bluetooth:realBluetooth,dongle:makeDongle()}:car;
  let station=null;
  const carLink=new CarLink({clock:world.host.now,bluetooth:radio.bluetooth,dongle:radio.dongle,saved:savedPair,log:t=>station?.log(t),
    save:paired=>{if(persist){mkdirSync(dirname(pairFile),{recursive:true});writeFileSync(pairFile,JSON.stringify({note:realCar?'Real car dongle pairing':'SIMULATED car dongle pairing',paired},null,1));}}});
  // Inject indicators only from the virtual bench. The adapter has no signal mapping.
  if(!realCar){
    const snapshot=carLink.snapshot.bind(carLink);
    carLink.snapshot=()=>car.telemetry(snapshot());
  }
  station=new Station({store:world.host.store,control:world.host.control,clock:world.host.now,simulation:true,
    car:carLink});
  // Extra names or addresses this server may be reached by, e.g. the Pi's address on the home network.
  const allowedHosts=['127.0.0.1','localhost','rd01.local','10.42.0.1',...(process.env.RD01_ALLOW_HOST??'').split(',').map(h=>h.trim().toLowerCase()).filter(Boolean)];
  const api=makeStationServer({store:world.host.store,token,control:world.host.control,station,allowedHosts,
    snapshotReader:realCamera?()=>readFreshPicture(realCamera):async()=>{throw Error('The simulator has no camera image');}});
  // realCamera (a snapshot folder): detections and pictures come from the real AI Camera instead of the
  // simulated scene. The camera is not on the simulated head, so its view does not turn with the head.
  // The camera stamps frames with the Pi's clock; the virtual droid runs on its own clock, so each frame
  // is re-stamped with the virtual time it arrived at (same machine, so the delay is a few milliseconds).
  let udp=null;
  if(realCamera){
    world.host.camera=false;
    udp=dgram.createSocket('udp4');
    udp.on('message',(packet,rinfo)=>{
      if(rinfo.address!=='127.0.0.1')return;
      let frame;try{frame=JSON.parse(packet.toString('utf8'));}catch{return;}
      if(frame&&typeof frame==='object')world.host.store.ingestCamera(Buffer.from(JSON.stringify({...frame,published_mono_ms:world.host.now()})));
    });
    udp.on('error',e=>console.error('Camera input error:',e.code??e.message));
    udp.bind(8765,'127.0.0.1');
  }
  const watch=setInterval(()=>{station.observe();carLink.poll();},200);
  const job={running:false,message:'',result:null};

  const actions={
    fault:({name,value})=>world.bench.setFault(name,value),
    slip:({deg})=>world.bench.slip(Number(deg)),
    head:({deg})=>world.bench.setHead(Number(deg)),
    reset:()=>world.bench.board.reset('run-pin reset'),
    power:({on})=>{world.bench.board.setPower(Boolean(on));if(on)world.bench.tmc.powerOn();},
    chip_temp:({value})=>world.bench.board.setChipTemperature(Number(value)),
    speed:({value})=>{world.speed=Math.max(.1,Math.min(4,Number(value)));},
    camera:({on})=>{world.host.camera=Boolean(on);},
    car:({type,...changes})=>car.set(changes),
    dongle_button:()=>car.pressButton(),
    host:({attached})=>{if(attached)world.host.attach();else world.host.detach();},
    param:({path,value})=>{const keys=String(path).split('.');let o=world.bench.params;for(const k of keys.slice(0,-1)){if(!Object.hasOwn(o,k))throw Error('Unknown parameter');o=o[k];}
      const last=keys.at(-1);if(!Object.hasOwn(o,last)||typeof o[last]!==typeof value)throw Error('Unknown parameter');o[last]=value;world.bench.log('inject',`${path} = ${value}`);world.bench.updateHall(false);},
    factory:()=>{world.bench.board.eraseJournal();world.bench.board.reset('journal erased');world.save();},
    commission:(options)=>{
      if(job.running)throw Error('Commissioning already running');
      Object.assign(job,{running:true,message:'Starting',result:null});
      commission(world,{...options,progress:m=>{job.message=m;}}).then(r=>{job.result=r;}).catch(e=>{job.result={ok:false,error:e.message};}).finally(()=>{job.running=false;world.save();});
    },
  };
  const state=()=>({simulation:true,token,firmware:{file:'V2-firmware-01/artifacts/rd01_v2.uf2',sha256:firmwareSha},speed:world.speed,lag_ms:Math.round(world.lagMs),
    bench:world.bench.snapshot(),events:world.bench.events.slice(-40),traffic:world.bench.traffic.slice(-40),
    car:realCar?null:car.state(),
    host:{attached:world.host.attached,camera:world.host.camera,control:world.host.control.snapshot(),status:world.host.store.snapshot()},job});

  const server=http.createServer(async(req,res)=>{
    try{
      const path=new URL(req.url,'http://x').pathname;
      const json=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
      if(path==='/api/info'){json(200,{demo:false,read_only:false,protocol:'RV2',generation:'v2',snapshot_hz:1,simulation:true});return;}
      if(path.startsWith('/api/')||path==='/station'||/^\/[a-z0-9-]+[.](mjs|webp|css)$/.test(path)){api.emit('request',req,res);return;}
      if(path==='/sim/state'){json(200,state());return;}
      if(path==='/sim/action'&&req.method==='POST'){
        const chunks=[];for await(const c of req)chunks.push(c);
        const body=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
        if(!Object.hasOwn(actions,body.type)){json(400,{error:'Unknown action'});return;}
        try{actions[body.type](body);json(200,{ok:true});}catch(e){json(400,{error:e.message});}
        return;
      }
      if(path==='/'||path==='/sim'){res.writeHead(302,{Location:'/sim/'});res.end();return;}
      const file=BENCH[path]?[webDir,...BENCH[path]]:null;
      if(!file){res.writeHead(404);res.end('Not found');return;}
      res.writeHead(200,{'Content-Type':file[2],'Cache-Control':'no-store','Content-Security-Policy':CSP,'X-Content-Type-Options':'nosniff'});
      res.end(await readFile(resolve(file[0],file[1])));
    }catch(e){if(!res.headersSent){res.writeHead(500);res.end('Request failed');}}
  });
  server.listen(port,host,()=>console.log(`RD01 SIMULATOR (no hardware) at http://${host==='0.0.0.0'?'localhost':host}:${server.address().port}/sim/\nFirmware image sha256 ${firmwareSha}`));
  world.run();
  server.on('close',()=>{
    clearInterval(watch);world.stop();udp?.close();
    process.off('SIGINT',stop);process.off('SIGTERM',stop);
  });
  const stop=()=>{clearInterval(watch);world.stop();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),500);};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  return {world,server,token,station,car,carLink};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.RD01_PORT??8760);
  startSimulator({port,host:process.env.RD01_SIM_HOST??'127.0.0.1',realCar:process.env.RD01_CAR==='real',
    realCamera:process.env.RD01_CAMERA_DIR||null});
}
