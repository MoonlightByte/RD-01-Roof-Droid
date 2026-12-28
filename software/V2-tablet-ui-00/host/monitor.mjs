// Default entry uses only the passive reader. A separately installed service
// can inject a supervised companion port. Raw motor routes stay disabled.
import {Companion} from './companion.mjs';
import {faultLog} from './fault-recovery.mjs';
import {cameraSwitch} from './sentry-rest.mjs';
import {startReceiver} from './gnss.mjs';
import {createHash} from 'node:crypto';
import {latestFrame,lastDriver} from './bench-feed.mjs';
import {HeadPosition} from './position.mjs';
import {linkProfile} from './link-profile.mjs';
import {serveTrial,serveUnits} from './avc.mjs';
import {streamCamera} from './video.mjs';
import {spawn,execFile} from 'node:child_process';
import dgram from 'node:dgram';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {LineDecoder,parseTelemetry} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
import {readSnapshot} from '../../V2-firmware-01/candidate/host/src/snapshots.mjs';
import {Station,makeStationServer,piHealth} from './station.mjs';
import {CarLink} from './carlink.mjs';
import {RouteMemory} from './route-memory.mjs';
import {bluetooth,makeDongle} from './bluez.mjs';
import {VisionFeed} from './vision-feed.mjs';

// Require advancing packets after startup, reboot or silence. Age is time
// since reception. Without clock sync this is never motion authority.
export function telemetryReader(store,clock=monotonicMs){
  let last;
  return new LineDecoder(line=>{
    let c;
    try{c=parseTelemetry(line);}catch{return;}
    const now=clock();
    if(!last||last.boot!==c.boot||now-last.at>750){
      last={boot:c.boot,seq:c.sequence,at:now};
      store.controller=null;
      return;
    }
    if(c.sequence<=last.seq||now-last.at<30)return;
    last={boot:c.boot,seq:c.sequence,at:now};
    store.ingestController(c,now);
  });
}

function listenToPico(store,station){
  const commissioning=station.position.commissioning;
  const retry=()=>setTimeout(()=>listenToPico(store,station),commissioning?750:5000);
  // A local operator may request the UART. flock is the actual arbiter.
  // The request expires even if the operator process is interrupted.
  function requested(){
    if(!commissioning)return false;
    try{return Math.abs(Date.now()-statSync('state/commission-home.request').mtimeMs)<3500;}
    catch{return false;}
  }
  if(requested())return retry();
  let position=null,closing=false,driver=null;
  if(commissioning)station.lastDriver=()=>driver??lastDriver();
  // The serial helper receives no stdin. Its only requests are clock and
  // read-only position and driver diagnostics. Telemetry and position use separate pipes.
  const reader=telemetryReader(store);
  const phase=new LineDecoder(line=>{
    if(closing)return;
    // Reload after acquiring the serial lock. An operator session may
    // have advanced the same checkpoint while the monitor was paused.
    if(!position)position=station.position=new HeadPosition(station.position.file,monotonicMs,commissioning);
    try{
      const sample=JSON.parse(line),controller=store.snapshot().controller;
      if(sample.driver){
        // The telemetry reader waits for a second packet at startup. Cache
        // the first reply meanwhile. Station.report still requires a matching
        // active controller boot before publishing any of these settings.
        if(commissioning&&(!controller||controller.boot===sample.driver.boot))driver=sample.driver;
        return;
      }
      position.update(sample,controller);
    }catch{/* truncated pipe */}
  });
  const child=spawn('flock',['--nonblock','--no-fork','/dev/serial0','/bin/sh','-c',
    'stty -F /dev/serial0 115200 raw -echo -ixon -ixoff -crtscts cs8 -parenb -cstopb && exec "$1" "$2"',
    'rd01',process.execPath,fileURLToPath(new URL('./phase-reader.mjs',import.meta.url))],
    {stdio:['ignore','pipe','inherit','pipe']});
  child.stdout.on('data',data=>reader.push(data));
  child.stdio[3].on('data',data=>phase.push(data));
  child.on('error',()=>console.warn('Unable to start telemetry reader'));
  const poll=commissioning?setInterval(()=>{
    if(!closing&&requested()){
      closing=true;position?.save();store.controller=null;
      child.kill('SIGTERM');
    }
  },150):null;
  child.on('close',()=>{
    clearInterval(poll);
    store.controller=null;
    retry();
  });
}

async function picture(directory){
  // latest.jpg and its digest are replaced in separate renames.
  for(let attempt=0;;attempt++){
    try{return await readSnapshot({directory});}
    catch(e){if(attempt>=3)throw e;await delay(25);}
  }
}

export function makeMonitor({store,token,station,allowedHosts,directory}){
  const continuous=Boolean(process.env.RD01_AVC_ENCODER);
  const dynamic=!continuous&&process.env.RD01_DYNAMIC_JPEG==='1';
  const avc=process.env.RD01_AVC_TRIAL==='1';
  const link=linkProfile(directory,dynamic);
  let tabletPicture=false,videoTiming=null;
  const digest=createHash('sha256');
  for(const name of ['scene.mjs','app.mjs','companion-ui.mjs','copilot.mjs','transport.mjs','avc.mjs','style.css','index.html','game.mjs','blockade.mjs','rd01.webp',
    'boot-check.mjs','circuit.mjs','guard.mjs','bench.mjs','vehicle-ui.mjs','vehicle-deck.mjs','vehicle-art.mjs','vehicle-assistant.mjs','driver.mjs','look-plan.mjs','service-model.mjs','nav-hud.mjs','nav-hud.css','addresses.mjs','nav-worker.mjs','map-pack.mjs','pilot.mjs','nav-scene.mjs','socal.mjs','deck.css','vehicle.css','deck.mjs','deck-grid.png','atlas.mjs','star-map.mjs','journey.mjs','routes.mjs','riverside.mjs','vehicle.webp','relief.webp']){
    digest.update(readFileSync(new URL('../public/'+name,import.meta.url)));
  }
  digest.update(JSON.stringify({dynamic,avc,continuous}));
  const revision=digest.digest('hex').slice(0,16);
  // Push each accepted camera result. The store is sealed, so its instance is wrapped here.
  const vision=new VisionFeed({store,clock:monotonicMs,scene:station.scene}),ingest=store.ingestCamera.bind(store);
  store.ingestCamera=packet=>{const accepted=ingest(packet);if(accepted){station.scene.update(store.camera,monotonicMs());vision.publish();}return accepted;};
  const quiet=setInterval(()=>vision.tick(),100);quiet.unref();
  const server=makeStationServer({store,token,station,control:null,allowedHosts,
    snapshotReader:()=>picture(directory),
    extra(req,res,path,json,authorised){
      const peer=req.socket.remoteAddress;
      if(path==='/api/video/avc'||path==='/api/video/units'){
        const units=path==='/api/video/units';
        const rate=Number(req.headers['x-rd01-trial']);
        const allowed=()=>{
          if(station.liveBench?.())return false;
          // The dedicated encoder keeps the camera and observations running.
          // Only the legacy bench trial takes the camera away from the station.
          if(continuous)return units&&rate===4;
          const car=station.car?.snapshot();
          return station.mode.value==='parked'&&
            !(car?.speed_kph>0)&&(!car?.gear||car.gear==='P')&&
            !['PANNING','CENTERING','REFERENCING','HOMING','BENCH_SCAN'].includes(store.snapshot().controller?.state);
        };
        if(req.method!=='GET')json(405,{error:'GET required'});
        else if(!authorised())json(401,{error:'Pairing required'});
        else if(!avc||!allowed()||![2,4,6].includes(rate))json(403,{error:'Video profile unavailable'});
        else if(units)serveUnits(res,directory,rate,allowed,monotonicMs,continuous);
        else serveTrial(res,directory,rate,allowed);
        return true;
      }
      if(path==='/api/station'&&req.method==='GET'&&authorised()){
        link.update(peer,req.headers['x-rd01-profile']);
        const lux=req.headers['x-rd01-lux'];
        if(typeof lux==='string'&&/^(0|[1-9][0-9]{0,5})$/.test(lux)&&Number(lux)<=200000){
          station.cabinLight={lux:Number(lux),at:station.clock()};
        }
        if(videoTiming?.peer===peer&&monotonicMs()-videoTiming.sent<2000){
          const {sequence,published,sent}=videoTiming;
          res.setHeader('X-RD01-Frame',[sequence,published,sent].join('/'));
        }
      }
      if(continuous&&(path==='/api/video'||path==='/api/snapshot')){
        if(!authorised())json(401,{error:'Pairing required'});
        else json(410,{error:'Use the native AVC stream'});
        return true;
      }
      if(path==='/api/vision'){
        if(req.method!=='GET')json(405,{error:'GET required'});
        else if(!authorised())json(401,{error:'Pairing token required'});
        else vision.serve(res,req.headers['x-rd01-scene']);
        return true;
      }
      if(path==='/api/video'){
        if(req.method!=='GET')json(405,{error:'GET required'});
        else if(!authorised())json(401,{error:'Pairing token required'});
        else streamCamera(res,directory,()=>link.rate(peer),sample=>{videoTiming={...sample,peer};});
        return true;
      }
      if(path==='/api/station')res.setHeader('X-RD01-UI',revision);
      if(path==='/api/station'&&req.method==='GET'&&req.headers['x-rd01-position']==='1'&&authorised()){
        const fix=station.receiver?.read();
        if(fix)res.setHeader('X-RD01-Fix',JSON.stringify(fix));
      }
      // One delivery receipt on the Pi. No client identifiers or images are logged.
      if(path==='/api/station'&&req.method==='GET'&&!tabletPicture&&req.headers['x-rd01-view']==='camera-visible'&&/Android/i.test(req.headers['user-agent']??'')){
        const vision=req.headers['x-rd01-vision']==='boxes-v1'?'boxes-v1':'observations';
        res.once('finish',()=>{
          if(res.statusCode===200&&!tabletPicture){
            tabletPicture=true;
            console.log('Android tablet reported a decoded camera frame. Vision response '+vision);
          }
        });
      }
      if(path==='/api/station/auto'){json(403,{error:'Monitor only'});return true;}
      if(path==='/api/info'&&req.method==='GET'){
        json(200,{demo:false,simulation:false,read_only:true,protocol:'RV2',generation:'v2',snapshot_hz:25,video:continuous?'avc-units-v1':'jpeg-v1',adaptive:!continuous,dynamic_quality:dynamic,avc_trial:avc&&!continuous,avc_units:avc,avc_continuous:avc&&continuous,revision});
        return true;
      }
      return false;
    }});
  server.once('close',()=>clearInterval(quiet));
  return server;
}

export function start(connect=listenToPico){
  const directory=process.env.RD01_CAMERA_DIR;
  if(!directory)throw Error('Camera directory required');
  const token=readFileSync('state/token','utf8').trim();
  const store=new ObservationStore();
  const station=new Station({store,clock:monotonicMs,control:null,health:piHealth});
  station.auto=false;
  if(process.env.RD01_GPSD==='1')station.receiver=startReceiver(monotonicMs);
  const commissioning=process.env.RD01_COMMISSION_HOME==='1';
  station.position=new HeadPosition(commissioning?'state/commissioning-home.json':'state/head-position.json',monotonicMs,commissioning);
  if(commissioning){
    station.liveBench=()=>latestFrame(store);
  }
  const shutdown=()=>{
    station.receiver?.close();
    station.companion?.stop('Service stopping');
    if(store.controller)station.position.save();
    setTimeout(()=>process.exit(0),150);
  };
  process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
  if(process.env.RD01_CAR==='real'){
    const path='state/car-link.json';
    let saved=null;
    try{saved=JSON.parse(readFileSync(path,'utf8')).paired??null;}
    catch(e){if(e.code!=='ENOENT')console.warn('Car pairing unavailable');}
    // Distances between turns only. Stays on the droid.
    const routeFile='state/route-memory.json';
    let trips=[];
    try{trips=JSON.parse(readFileSync(routeFile,'utf8')).trips;}catch{}
    const routes=new RouteMemory({trips,save:t=>writeFileSync(routeFile,JSON.stringify({note:'Metres between turns',trips:t}))});
    station.car=new CarLink({adaptive:true,clock:monotonicMs,bluetooth,dongle:makeDongle(),saved,routes,
      log:t=>station.log(t),save:paired=>writeFileSync(path,JSON.stringify({note:'Real car dongle pairing',paired},null,1))});
  }
  const allowedHosts=['127.0.0.1','localhost','rd01.local','10.42.0.1',
    ...(process.env.RD01_ALLOW_HOST??'').split(',').map(h=>h.trim().toLowerCase()).filter(Boolean)];
  station.faultLog=faultLog('state/faults.jsonl');
  station.cameraPower=cameraSwitch((on,done)=>execFile('systemctl',['--user',on?'start':'stop','rd01-camera.service'],{timeout:15000},done));
  // A restart of this service must never leave the camera off.
  station.cameraPower(true);
  const server=makeMonitor({store,station,token,directory,allowedHosts});
  server.listen(8760,process.env.RD01_MONITOR_HOST??'127.0.0.1',()=>{
    station.companion=new Companion(station);
    const port=connect(store,station);
    if(connect!==listenToPico)station.companion.port=port;
    else setInterval(()=>station.companion.tick(),200);
    const udp=dgram.createSocket('udp4');
    udp.on('message',(packet,info)=>{if(info.address==='127.0.0.1')store.ingestCamera(packet);});
    udp.on('error',()=>console.warn('Camera detections unavailable'));
    udp.bind(8765,'127.0.0.1');
    setInterval(()=>station.observe(),200);
    if(station.car){
      const poll=async()=>{await station.car.poll();setTimeout(poll,Math.min(500,Math.max(10,station.car.nextPoll-monotonicMs())));};
      poll();
    }
  });
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))start();
