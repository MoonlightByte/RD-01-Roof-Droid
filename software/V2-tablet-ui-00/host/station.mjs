// Station service: the web layer for the seven-screen tablet page.
// It wraps the sealed V2-firmware-01 host server (imported, never edited) and adds
//   GET  /api/station        one combined, read-only report for the tablet
//   POST /api/station/mode   pilot-confirmed PARKED / UNDER WAY (only while there is no car link)
//   POST /api/station/auto   the driver's on / off switch for everything the droid does by itself
//   POST /api/station/car    search / pair / forget / test the car dongle (see carlink.mjs)
// All motion still goes through the sealed operator control and its lease rules.
// One thing here can move the head: the sentry reaction (see `sentry`), and only while the
// driver has left the droid switched on.
import http from 'node:http';
import {gzip} from 'node:zlib';
import os from 'node:os';
import {readFile} from 'node:fs/promises';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeServer} from '../../V2-firmware-01/candidate/host/src/server.mjs';

const publicDir=resolve(dirname(fileURLToPath(import.meta.url)),'../public');
const CSP="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";
const FILES={'/copilot.mjs':['copilot.mjs','text/javascript'],'/transport.mjs':['transport.mjs','text/javascript'],'/avc.mjs':['avc.mjs','text/javascript'],'/':['index.html','text/html; charset=utf-8'],'/station':['index.html','text/html; charset=utf-8'],'/app.mjs':['app.mjs','text/javascript'],'/game.mjs':['game.mjs','text/javascript'],'/blockade.mjs':['blockade.mjs','text/javascript'],'/style.css':['style.css','text/css'],'/rd01.webp':['rd01.webp','image/webp']};
for (const name of ["companion-ui.mjs","atlas.mjs","star-map.mjs","journey.mjs","routes.mjs","riverside.mjs","vehicle.webp","relief.webp"]) FILES["/"+name]=[name,name.endsWith(".webp")?"image/webp":"text/javascript"];
FILES['/deck-grid.png']=['deck-grid.png','image/png'];
for(const name of ['boot-check.mjs','circuit.mjs','guard.mjs','bench.mjs','vehicle-ui.mjs','vehicle-deck.mjs','vehicle-art.mjs','vehicle-assistant.mjs','driver.mjs','look-plan.mjs','service-model.mjs','nav-hud.mjs','nav-scene.mjs','map-pack.mjs','pilot.mjs','nav-worker.mjs','addresses.mjs','socal.mjs'])FILES['/'+name]=[name,'text/javascript'];
for(const part of ['roads','height','city','land','addresses']){
  const name='socal-'+part+'.bin';FILES['/'+name]=[name,'application/octet-stream'];
}
FILES['/vehicle.css']=['vehicle.css','text/css'];
FILES['/deck.css']=['deck.css','text/css'];
FILES['/deck.mjs']=['deck.mjs','text/javascript'];
FILES['/portrait.webp']=['portrait.webp','image/webp'];
FILES['/nav-hud.css']=['nav-hud.css','text/css'];
FILES['/nav-instruments.png']=['nav-instruments.png','image/png'];
import {Evidence,watched} from '../public/scene.mjs';
FILES['/scene.mjs']=['scene.mjs','text/javascript'];
import {observations,CAMERA_FOV_DEG} from '../public/copilot.mjs';
export {observations,CAMERA_FOV_DEG};

/** Readings a Raspberry Pi host can report about itself. Returns null fields when a source is missing. */
export async function piHealth(){
  let cpu_temp_c=null;try{cpu_temp_c=Number(await readFile('/sys/class/thermal/thermal_zone0/temp','utf8'))/1000;}catch{/* not a Pi */}
  return {cpu_temp_c,load_1m:os.loadavg()[0],cores:os.cpus().length,memory_used_mb:Math.round((os.totalmem()-os.freemem())/1048576),memory_total_mb:Math.round(os.totalmem()/1048576),uptime_s:Math.round(os.uptime())};
}

// Where to look for each thing the car reports open. ASSUMED left-hand drive; 0 is the front,
// angles grow to the right. Mirror DRIVER_SIDE for a right-hand-drive car.
export const DRIVER_SIDE='left';
const side=(left,deg)=>(DRIVER_SIDE==='left')===left?360-deg:deg;
export const LOOK_AT={'driver door':side(true,90),'passenger door':side(false,90),'rear driver door':side(true,120),'rear passenger door':side(false,120),bonnet:0,boot:180};
const requestId=()=>randomBytes(16).toString('hex');

export class Station {
  constructor({store,control,clock,health=async()=>null,simulation=false,car=null}){
    Object.assign(this,{store,control,clock,health,simulation,car});
    // Sleep watch: what came near while the car was asleep. `watch` is the current or last sleep.
    this.watch=null;this.seen=new Map();this.scene=new Evidence();this.watchFrame=null;
    // Sentry: the car woke while still locked. `guard` is the host's own control session for it.
    this.alert=null;this.guard=null;this.guardRetryAt=-Infinity;this.auto=true;
    // Unknown defaults to the calmer, restricted behaviour.
    this.mode={value:'under_way',source:'default',set_mono_ms:clock()};
    this.events=[];this.last={state:null,boot:null,faults:'',session:false,online:null};this.hostHealth=null;this.healthAt=-Infinity;
    this.log('Station service started');
  }
  log(text){this.events.push({wall_ms:Date.now(),mono_ms:this.clock(),text});if(this.events.length>60)this.events.splice(0,20);}
  /** Watches for changes worth recording; call a few times per second. */
  observe(){
    const c=this.store.snapshot().controller,s=this.control?.snapshot(),l=this.last;
    const online=Boolean(c);
    if(online!==l.online){if(l.online!==null||online)this.log(online?'Controller reports received':'Controller reports lost');l.online=online;}
    if(c){
      if(c.boot!==l.boot){if(l.boot)this.log('Controller restarted');l.boot=c.boot;l.state=null;l.faults='';}
      if(c.state!==l.state){this.log('Head state: '+c.state.replaceAll('_',' ').toLowerCase());l.state=c.state;}
      const f=c.faults.join(', ');if(f!==l.faults){this.log(f?'Fault latched: '+f:'Faults cleared');l.faults=f;}
    }
    const session=Boolean(s?.session_active);
    if(session!==l.session){this.log(session?(this.guard?'Controls held for sentry':'Tablet took controls'):'Controls released: '+(s?.reason??'no reason given'));l.session=session;}
    const now=this.clock();
    this.followCar(now,c);
    if(now-this.healthAt>=1000){this.healthAt=now;Promise.resolve(this.health()).then(h=>{this.hostHealth=h;}).catch(()=>{this.hostHealth=null;});}
  }
  /** With a working car link the mode follows the car: P is parked, a silent car is asleep,
   *  anything else is under way. Without one the pilot's tap decides, as before. */
  followCar(now,controller){
    const car=this.car?.snapshot(),state=car?.values_assumed===true&&!car.simulated?null:car?.state??null;
    let value=state==='asleep'?'asleep':state==='parked'?'parked':state?'under_way':null;
    // Sentry: a car that wakes while still locked has not been woken by its driver. The sleep
    // watch carries on, and the alert lasts until the car is unlocked, driven or asleep again.
    const wasWatching=this.mode.source==='car'&&this.mode.value==='asleep';
    if(value==='parked'&&car.locked&&wasWatching){
      value='asleep';
      const open=car.open??[],source=open.find(d=>Object.hasOwn(LOOK_AT,d))??null;
      if(!this.alert){this.alert={id:requestId(),since_wall_ms:Date.now(),source:null,bearing_deg:null};this.note('car woke while locked',null);}
      if(source&&source!==this.alert.source){this.alert.source=source;this.alert.bearing_deg=LOOK_AT[source];this.note(source+' opened',LOOK_AT[source]);}
    }else if(this.alert){this.alert=null;}
    this.sentry(controller);
    if(value===null){if(this.mode.source==='car'){this.endWatch();this.mode={value:'under_way',source:'default',set_mono_ms:now};this.log('Car state unknown: mode back to UNDER WAY');}return;}
    if(this.mode.value!==value||this.mode.source!=='car'){
      this.log({asleep:'Car asleep: sleep watch started',parked:'Car in Park',under_way:'Car under way'}[value]);
      if(value==='asleep'){this.watch={from_wall_ms:Date.now(),to_wall_ms:null,sightings:[]};this.seen.clear();this.watchFrame=null;}else this.endWatch();
      this.mode={value,source:'car',set_mono_ms:now};
    }
    this.mode.alert=Boolean(this.alert);
    if(value!=='asleep')return;
    const frame=this.store.camera,status=this.store.snapshot();
    if(!frame?.inference_valid||(status.camera.status??'observing')!=='observing'||now-frame.published_mono_ms>1000){
      this.seen.clear();this.watchFrame=null;return;
    }
    const seq=frame.sequence??frame.published_mono_ms,previous=this.watchFrame;
    if(previous&&previous.source===frame.source&&previous.seq===seq)return;
    if(!previous||previous.source!==frame.source||seq<previous.seq)this.seen.clear();
    else if(frame.published_mono_ms-previous.at>1000){
      // No proof of departure during an observation gap. Restart absence timers.
      for(const name of this.seen.keys())this.seen.set(name,now);
    }
    this.watchFrame={seq,source:frame.source,at:frame.published_mono_ms};
    const counts={...status.camera.counts,...this.scene.update(frame,now)};
    const current=new Map();
    for(const o of observations(frame,controller,now,counts))if(watched.has(o.name))current.set(o.name,o);
    const event=(name,change,bearing_deg)=>{
      this.watch.sightings.push({wall_ms:Date.now(),mono_ms:now,name,change,bearing_deg});
      if(this.watch.sightings.length>200)this.watch.sightings.shift();
      this.log('Sleep watch: '+name+(change==='appeared'?' appeared':' left view'));
    };
    for(const [name,o] of current){
      if(!this.seen.has(name))event(name,'appeared',o.bearing_deg);
      this.seen.set(name,now);
    }
    // Ten seconds of valid empty observations. This reports visibility, not physical travel.
    for(const [name,last] of this.seen)if(!current.has(name)&&now-last>=10000){
      event(name,'left',null);this.seen.delete(name);
    }
  }
  note(name,bearing_deg){
    this.watch?.sightings.push({wall_ms:Date.now(),mono_ms:this.clock(),name,bearing_deg,alert:true});this.log('Sentry alert: '+name);
  }
  /** Sentry reaction: turn to look at what the car reports open; with no direction, look around once.
   *  Uses the host's own control session, so it works with the tablet asleep. If the tablet holds
   *  the controls, the tablet page does the same turn instead. Releasing centres the head. */
  sentry(controller){
    const control=this.control;if(!control)return;
    const drop=()=>{const g=this.guard;this.guard=null;if(g)try{control.release(g.lease);}catch{/* already gone */}};
    if(!this.alert||!this.auto){drop();return;}
    const now=this.clock();
    if(!this.guard){
      // An unattended alert must never initiate homing or recover a fault.
      if(now<this.guardRetryAt||controller?.state!=='READY'||!controller.reference_valid||
         controller.faults.length||!control.snapshot().can_acquire)return;
      try{this.guard={lease:control.acquire({motion_enabled:true}).lease,alert:this.alert.id,target:null,stops:[90,180,270,0],waitUntil:0};this.log('Sentry took controls');}
      catch{this.guardRetryAt=now+3000;}
      return;
    }
    const g=this.guard;
    try{control.renew(g.lease);}catch{this.guard=null;this.guardRetryAt=now+3000;return;}
    const s=control.snapshot();if(!s.actions.yaw)return;                 // still enabling or homing
    const op=s.operation,moving=op&&['awaiting-ack','accepted'].includes(op.status);
    const go=deg=>{g.target=deg;control.command({lease:g.lease,request_id:requestId(),action:'YAW',argument_mdeg:deg*1000});};
    try{
      if(this.alert.bearing_deg!==null){if(g.target!==this.alert.bearing_deg){g.stops=[];go(this.alert.bearing_deg);}return;}
      if(moving||now<g.waitUntil||!g.stops.length)return;
      if(g.target!==null&&g.waitUntil<=0){g.waitUntil=now+1500;return;}  // pause at each stop for fresh frames
      g.waitUntil=0;go(g.stops.shift());
    }catch{drop();this.guardRetryAt=now+3000;}
  }
  setAuto(on){
    if(typeof on!=='boolean')throw Error('on must be true or false');
    if(on!==this.auto)this.log(on?'Driver switched the droid on':'Driver switched the droid off');
    this.auto=on;return {auto:on};
  }
  endWatch(){if(this.watch&&this.watch.to_wall_ms===null){this.watch.to_wall_ms=Date.now();this.log(`Sleep watch ended: ${this.watch.sightings.length} sighting(s)`);}}
  setMode(value){
    if(this.mode.source==='car')throw Error('Mode follows the car');
    if(!['parked','under_way'].includes(value))throw Error('Unknown mode');
    if(value!==this.mode.value)this.log(value==='parked'?'Pilot confirmed PARKED':'Mode set to UNDER WAY');
    this.mode={value,source:'pilot',set_mono_ms:this.clock()};return this.mode;
  }
  report(localVision=false){
    const bench=this.liveBench?.();
    // Do not reuse the pre-move estimate if the operator feed expires.
    // The monitor creates a new position reader after reacquiring the port.
    if(bench)this.pausedPosition=this.position;
    const now=this.clock(),status={...this.store.snapshot(),read_only:!this.control,control:this.control?.snapshot()??null};
    // Saved driver diagnostics survive a Pi reboot. Never attach them to
    // a different controller boot, or to a report with no controller.
    const saved=bench?null:this.lastDriver?.();
    const current=(saved?.live===false||saved?.live===true&&this.companion?.port)&&typeof saved.boot==='string'&&saved.boot===status.controller?.boot;
    const camera=this.store.camera,proof=this.control?.controllerClock?.proof??null;
    return {schema:1,simulation:this.simulation,generated_mono_ms:now,mode:this.mode,status,
      head_position:bench?.position??(this.position===this.pausedPosition?null:this.position?.report(status.controller)??null),
      ...(this.companion?{companion:this.companion.snapshot()}:{}),
      motor:bench?bench.motor:current?saved:null,
      // Opt-in only. Existing monitors keep receiving complete observations.
      ...(localVision ? {scene_v1:{counts:this.scene.update(camera,now)},vision_v1:status.camera.status==='observing' ? {
        source:camera.source,sequence:camera.sequence,published_mono_ms:camera.published_mono_ms,
        detections:camera.detections} : null} :
        {observations:observations(camera,status.controller,now,status.camera.counts)}),
      camera:{fov_deg:CAMERA_FOV_DEG,fov_assumed:true,width:camera?.width??null,height:camera?.height??null,frame_age_ms:camera?now-camera.published_mono_ms:null},
      controller_link:proof?{round_trip_ms:Math.round(proof.uncertainty*2),proof_age_ms:now-proof.at}:null,
      host:this.hostHealth,car:this.car?this.car.snapshot():{fitted:false,link:'unavailable'},
      auto:this.auto,sentry:this.alert?{...this.alert,host_has_controls:Boolean(this.guard)}:null,
      sleep_watch:this.watch?{...this.watch,sightings:this.watch.sightings.slice(-8),count:this.watch.sightings.length}:null,events:this.events.slice(-12)};
  }
}

export function makeStationServer({store,control,token,station,snapshotReader,allowedHosts=['127.0.0.1','localhost','rd01.local','10.42.0.1'],extra=null}){
  const sealed=makeServer({store,token,control,snapshotReader,allowedHosts});
  const digest=s=>createHash('sha256').update(s).digest(),secret=digest(token);
  return http.createServer(async(req,res)=>{
    try{
      const hostHeader=req.headers.host??'',host=/^([a-zA-Z0-9.-]+)(:[0-9]{1,5})?$/.exec(hostHeader)?.[1].toLowerCase();
      if(!host||!allowedHosts.includes(host)){res.writeHead(403);res.end('Host rejected');return;}
      const path=new URL(req.url,'http://x').pathname;
      const json=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
      const authorised=()=>typeof req.headers.authorization==='string'&&req.headers.authorization.startsWith('Bearer ')&&timingSafeEqual(secret,digest(req.headers.authorization.slice(7)));
      if(extra&&await extra(req,res,path,json,authorised))return;
      if(path==='/api/station'){
        if(req.method!=='GET'){res.writeHead(405,{Allow:'GET'});res.end();return;}
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        // Only compress the read-only report. JPEG and MP4 already have codecs.
        const body=Buffer.from(JSON.stringify(station.report(req.headers['x-rd01-vision']==='boxes-v1')));
        const headers={'Content-Type':'application/json','Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff','Vary':'Accept-Encoding, X-RD01-Vision'};
        const accepts=(req.headers['accept-encoding']??'').split(',').some(entry=>{
          const [name,weight]=entry.trim().toLowerCase().split(/;\s*/);
          return name==='gzip'&&(weight===undefined||Number(weight.replace(/^q=/,''))>0);
        });
        if(!accepts||body.length<1024){res.writeHead(200,headers);res.end(body);return;}
        gzip(body,{level:1},(error,compressed)=>{
          if(res.destroyed)return;
          const use=!error&&compressed.length<body.length;
          if(use)headers['Content-Encoding']='gzip';
          res.writeHead(200,headers);res.end(use?compressed:body);
        });
        return;
      }
      if(path==='/api/station/companion'&&station.companion){
        if(req.method!=='POST'){json(405,{error:'POST required'});return;}
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        if(req.headers.origin!=='http://'+hostHeader){json(403,{error:'Same-origin request required'});return;}
        const chunks=[];let size=0;
        for await(const chunk of req){
          if((size+=chunk.length)>256){json(413,{error:'Request too large'});return;}
          chunks.push(chunk);
        }
        try{json(200,station.companion.request(JSON.parse(Buffer.concat(chunks).toString('utf8'))));}
        catch(e){json(409,{error:e.message});}
        return;
      }
      if(path==='/api/station/mode'){
        if(req.method!=='POST'){res.writeHead(405,{Allow:'POST'});res.end();return;}
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        if(req.headers.origin!=='http://'+hostHeader){json(403,{error:'Same-origin request required'});return;}
        const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>256){json(413,{error:'Request too large'});return;}chunks.push(c);}
        try{json(200,station.setMode(JSON.parse(Buffer.concat(chunks).toString('utf8')).mode));}catch(e){json(400,{error:e.message});}
        return;
      }
      if(path==='/api/station/auto'){
        if(req.method!=='POST'){res.writeHead(405,{Allow:'POST'});res.end();return;}
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        if(req.headers.origin!=='http://'+hostHeader){json(403,{error:'Same-origin request required'});return;}
        const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>256){json(413,{error:'Request too large'});return;}chunks.push(c);}
        try{json(200,station.setAuto(JSON.parse(Buffer.concat(chunks).toString('utf8')).on));}catch(e){json(400,{error:e.message});}
        return;
      }
      if(path==='/api/station/car'){
        if(req.method!=='POST'){res.writeHead(405,{Allow:'POST'});res.end();return;}
        if(!authorised()){json(401,{error:'Pairing token required'});return;}
        if(req.headers.origin!=='http://'+hostHeader){json(403,{error:'Same-origin request required'});return;}
        if(!station.car){json(404,{error:'This droid has no car link'});return;}
        const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>256){json(413,{error:'Request too large'});return;}chunks.push(c);}
        try{
          const body=JSON.parse(Buffer.concat(chunks).toString('utf8')),car=station.car;
          if(body.action==='search')await car.search();else if(body.action==='pair')await car.pair(String(body.address));
          else if(body.action==='forget')await car.forget();
          else if(body.action==='test')await car.test();
          else if(body.action==='pause'||body.action==='resume')car.pause(body.action==='pause');
          else throw Error('Unknown action');
          json(200,car.snapshot());
        }catch(e){json(400,{error:e.message});}
        return;
      }
      if(path.startsWith('/api/')){sealed.emit('request',req,res);return;}
      if(req.method!=='GET'||!Object.hasOwn(FILES,path)){res.writeHead(404);res.end('Not found');return;}
      const [file,type]=FILES[path];
      res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':CSP,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      res.end(await readFile(resolve(publicDir,file)));
    }catch{if(!res.headersSent){res.writeHead(500);res.end('Request failed');}}
  });
}
