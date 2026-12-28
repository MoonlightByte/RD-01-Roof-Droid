import {installDeck,updateDeck,resetDeck,portraitFrame} from './deck.mjs';
// RD01 Co-pilot tablet page: Bridge, Head, Vision, Health, Link.
//   GET  /api/info, /api/station, /api/snapshot
//   POST /api/control/{acquire,renew,release,command}, /api/station/mode, /api/station/car
// Only DROID ON requests a tablet lease. Renew every 250 ms and release on hide.
// Halt, Motor off and Lamp off never need the lease. Nothing is shown that the droid did not report.
// The PLAY screen is a game (game.mjs); a real alert always ends it.
import {SceneMemory,Discoveries,filterScene,categories} from './scene.mjs';
import {observations,alignEventTimes,readVision,describeScene,ViewTracks,journal,watchCue,RoadWatch,PersonAlert} from './copilot.mjs';
import {LinkStats,latestJPEG,overlaySkew,RunHistory} from './transport.mjs';
import {canTrial,decodeTrial} from './avc.mjs';
import {attachCompanion} from './companion-ui.mjs';
import {bootPanel} from './boot-check.mjs';
import {circuitPanel} from './circuit.mjs';
import {guardView,WatchLog} from './guard.mjs';
import {drivePanel} from './bench.mjs';
let bench,bootChecks,circuit,guard;
import {navigatorHUD} from './nav-hud.mjs';
import {FollowUp,tripReport} from './pilot.mjs';
import {attachAtlas} from './atlas.mjs';
import {attachVehicle} from './vehicle-ui.mjs';
let atlas,vehicleUI;
import {createGame} from './game.mjs';
const $=id=>document.getElementById(id);
const installed=document.documentElement.dataset.copilot;
const softwareScreen=!!window.RD01Documents?.softwareScreen?.();
if(softwareScreen)document.documentElement.classList.add('software-screen');
// Compare display-only rows before mutating the software-rendered page.
function setRows(node,rows){
  if(node.childNodes.length===rows.length&&rows.every((r,i)=>r.isEqualNode(node.childNodes[i])))return;
  node.replaceChildren(...rows);
}
// Health and Link show ages and round trips that differ at every report. They are read, not
// watched: once a second, and at once after a change of page.
let slowPage='',slowAt=-Infinity;
function slowDue(){
  const now=performance.now();
  if(page===slowPage&&now-slowAt<1000)return false;
  slowPage=page;slowAt=now;return true;
}
const launchId=new URLSearchParams(location.search).get('load');
if(installed)$('client-build').textContent='Tablet app '+installed;
const log=journal(localStorage),tracks=new ViewTracks();
let previousHealth='',autoLook=false,lastCue=null,watchText='',readySince=null,lastCueSpeech=-Infinity;
const SVG='http://www.w3.org/2000/svg';
const el=(name,attrs={},text)=>{const n=document.createElementNS(SVG,name);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n;};
const hide=(node,hidden)=>node.toggleAttribute('hidden',hidden);   // SVG elements have no .hidden property
const hashToken=/[#&]token=([A-Za-z0-9._~-]{32,})/.exec(location.hash)?.[1];
if(hashToken){sessionStorage.setItem('rd01-token',hashToken);history.replaceState(null,'',location.pathname);}
let token=sessionStorage.getItem('rd01-token')??'',lastSuccess=-Infinity,demo=false,simulation=false;
let lease=null,leaseCreated=Infinity,renewing=false,posting=false,lastControl=null,lastOperationKey=null;
let sweep=null,mode='under_way',report=null,page='bridge',haltUnacked=false;
let revision=null,streamEnabled=false,monitor=true,snapshotBusy=false,snapshotGeneration=0,hasPicture=false,pictureSeen=false;
const view={yaw:null,shown:null,online:false},temps=[];

const STATES={
  UNCOMMISSIONED:['hold','I need my bench setup before I can move.'],
  UNHOMED:['hold','I have not found home yet. Tap a look button to start.'],
  HOMING:['move','Finding my home mark.'],
  READY:['ok','Ready.'],
  PANNING:['move','Turning.'],
  CENTERING:['move','Returning to the front.'],
  REFERENCING:['move','Checking my home mark.'],
  HALTED:['hold','Stopped.'],
  REFERENCE_FAULT:['bad','Home mark lost. Check me, then press DROID ON.'],
  HARD_FAULT:['bad','Fault latched. Inspect me and restart the controller.'],
  BENCH_SCAN:['move','Bench setup scan running.'],
};
const FAULTS=['reference','sensor-wiring','driver','hard-timeout'];
const WARM=new Set(['possible cyclist','person','bicycle','motorcycle']);
const NAMES={bridge:'BRIDGE',head:'HEAD',vision:'VISION',health:'DROID HEALTH',link:'LINK',car:'MAPS',vehicle:'VEHICLE',game:'PLAY'};

// ---- words ----------------------------------------------------------------------
const norm=a=>((a%360)+360)%360;
function bearing(b){const a=Math.round(norm(b))%360;return a===0?'0° FRONT':a===180?'180° REAR':a<180?`${a}° RIGHT`:`${360-a}° LEFT`;}
function sector(b){const a=norm(b);return a<=45||a>=315?'ahead':a<135?'to the right':a<=225?'behind us':'to the left';}
const facing=b=>({'ahead':'FRONT','to the right':'RIGHT','behind us':'REAR','to the left':'LEFT'})[sector(b)];
const cap=s=>s[0].toUpperCase()+s.slice(1);
const ago=ms=>ms==null?'no data':ms<950?`${(Math.max(0,ms)/1000).toFixed(1)} s ago`:`${Math.round(ms/1000)} s ago`;
const clock=ms=>{const s=Math.floor(ms/1000);return `${String(Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
function cell(id,text,tone=''){const n=$(id);if(n.textContent!==String(text))n.textContent=text;if(n.className!==tone)n.className=tone;}
let feedbackTimer;
function say(text,spoken=false){
  $('command-result').textContent=text;
  const show=!!text&&!spoken&&page==='bridge';
  $('command-result').classList.toggle('feedback',show);
  clearTimeout(feedbackTimer);
  if(show)feedbackTimer=setTimeout(()=>$('command-result').classList.remove('feedback'),5500);
}

// ---- droid ----------------------------------------------------------------------
const droids=Array.from(document.querySelectorAll('.droid-slot'),slot=>{
  const model=document.createElement('div');model.className='droid offline';
  model.setAttribute('aria-hidden','true');slot.append(model);return model;
});
// The pilot-facing character is expressive. Only the separate dial and
// observation cone indicate actual referenced heading.
const aft=$('aft');
installDeck(name=>go(name));
let drawing=-1,frameAt=0,pose=0,speed=0,actionAt=-2000,sign=1;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
function react(direction=1){actionAt=performance.now();sign=direction;}
function animateModel(now){
  if(document.hidden||page==='game'||page==='car'||page==='vehicle'||guard?.shown||now-frameAt<30)return;
  const dt=Math.max(0,Math.min(.06,(now-frameAt)/1000));frameAt=now;
  const t=now/1000,u=(now-actionAt)/1000;
  const talking=now<speakingUntil,hearing=now<calledUntil;
  const moving=report?.status.controller?.state;
  const busy=['PANNING','CENTERING','REFERENCING','HOMING','BENCH_SCAN'].includes(moving);
  const live=(view.online||talking||hearing||u<1.2)&&!reduced.matches;
  // A brief look to either side and a damped return to the pilot.
  const glance=(t+5)%9;
  let goal=0;
  if(live){
    if(busy)goal=view.shown===null?22*Math.sin(t*2):26*Math.sin(view.shown*Math.PI/180);
    else if(talking)goal=13*Math.sin(10*t)+6*Math.sin(19*t);
    else if(hearing)goal=8*Math.sin(3*t);
    else if(u<1.2)goal=sign*33*Math.sin(5.24*u)*Math.exp(-1.6*u);
    else if(aft.dataset.eye==='drive')goal=-9;
    else if(aft.dataset.eye==='sentry')goal=12+10*Math.sin(t*.65);
    else if(!softwareScreen&&!report?.companion&&mode==='parked'&&glance<2.4)goal=(Math.floor((t+5)/9)%2?1:-1)*27*Math.sin(glance*1.31)**2;
  }
  const delta=norm(goal-pose+180)-180;
  speed+=(Math.max(-180,Math.min(180,delta*9))-speed)*(1-Math.exp(-14*dt));
  pose=reduced.matches?0:norm(pose+speed*dt);
  const frame=Math.round(pose/2.5)%144,rad=frame*Math.PI/72;
  const shine=(!view.online||Math.cos(rad)<.42)?0:
    (talking&&live ? .7+.28*Math.sin(23*t) : hearing?1:.45);
  if(frame!==drawing){
    for(const d of droids){
      if(!d.closest('#p-'+page))continue;
      if(d.closest('#aft')){portraitFrame(d,frame);continue;}
      d.style.backgroundPosition=`${frame%12*100/11}% ${Math.floor(frame/12)*100/11}%`;
      d.style.setProperty('--x',(50+27.7*Math.sin(rad))+'%');
      d.style.setProperty('--y',(30.8+12.2*Math.cos(rad))+'%');
    }
    drawing=frame;
  }
  if(page==='bridge')aft.classList.toggle('speaking',talking);
  const style=$('p-'+page).style,level=shine.toFixed(2);
  if(style.getPropertyValue('--shine')!==level)style.setProperty('--shine',level);
}
let waveActive=true,lastRotation='',paintPanels=null;
const STANDBY_MS=60000, PROBE_MS=5000;
let economy=false,dimmed=null,wasSentry=false;
let standby=false,outage=false,idleTimer,pollTimer,polling=false;
let activeTimers=[];

function frame(){
  if(document.hidden||standby)return;
  if(page!=='head'&&page!=='bridge')return;
  const yaw=view.yaw;
  if(yaw===null)view.shown=null;
  else if(view.shown===null)view.shown=yaw;
  else{const d=((yaw-view.shown+540)%360)-180;view.shown=norm(view.shown+(Math.abs(d)<.05?d:d*.18));}
  const known=view.shown!==null;
  if(page==='head'||page==='bridge'&&showAround){hide($('pointer'),!known);hide($('cone'),!known);}
  if(known&&(page==='head'||page==='bridge'&&showAround)){
    const rotation='rotate('+view.shown.toFixed(2)+')';
    if(lastRotation!==rotation){
      lastRotation=rotation;
      $('pointer').setAttribute('transform',rotation);
      $('cone').setAttribute('transform',rotation);
    }
  }
  // Draw alongside live video instead of scheduling a second, independent repaint.
  const now=performance.now();
  animateModel(now);wave();
}

// ---- pages and mode ---------------------------------------------------------------
let showAround=false,regional;
function positionCamera(){
  const bridge=page==='bridge'&&!showAround,head=page==='head',mini=!bridge&&!head&&page!=='vision';
  if(!bridge&&!nativeOnly)leaveSurface();
  if(bridge&&stream&&canSurface&&preferSurface&&!surfaceBlocked&&performance.now()>=nativeRetry){
    snapshotGeneration++;stream.abort();
  }
  if(!mini)stats.fullView(performance.now());
  hide($('around'),!showAround);hide($('bridge-camera'),!bridge);
  const dock=document.querySelector('.brand');
  dock.append($('mini'));
  document.body.classList.toggle('preview',mini);
  hide($('mini'),!mini);hide($('brand-name'),mini&&!monitor);
  $('map-toggle').querySelector('span').textContent=showAround?'Camera':'Around you';
  $('map-toggle').setAttribute('aria-pressed',String(showAround));
  $(bridge?'bridge-camera':head?'head-camera':mini?'mini':'frame').append($('picture'));
}
$('map-toggle').addEventListener('click',()=>{showAround=!showAround;positionCamera();paintPanels?.();});
$('local-link').addEventListener('click',()=>go('link'));
$('local-history').addEventListener('click',()=>go('health'));
for(const id of ['mini','bridge-camera'])$(id).addEventListener('click',()=>{
  if(report?.companion?.rest?.camera_off)companion.wakeCamera();
  go('vision');
});
function go(name,section,options){
  guard?.touch();
  vehicleUI?.close();
  if(regional?.active())regional.close();
  if(name!=='bridge')bench?.leave();
  if(name==='game')companion.suspend();
  if(name!==page)companion.suspendConfirm();
  react(['head','health','vehicle'].includes(name)?-1:1);
  if(name!=='vision'){trial?.abort();$('p-vision').classList.remove('expanded');$('vision-expand').textContent='Expand';}
  if(name!=='game')game?.cancelFollow();
  $('maps-tab').classList.remove('sel');
  if(name==='bridge')showAround=false;
  if(name!==page)slowPage='';
  page=name;drawing=-1;positionCamera();
  document.body.classList.toggle('on-bridge',name==='bridge');
  if(name==='bridge'){bridgeClock();bridgeComms();}
  for(const s of document.querySelectorAll('.page'))s.hidden=s.id!=='p-'+name;
  for(const b of document.querySelectorAll('.tabs button[data-page]'))b.classList.toggle('sel',b.dataset.page===name);
  $('screen-name').textContent=NAMES[name];
  atlas?.page(name);
  if(name==='vehicle')vehicleUI.open(section,options);
  if(name==='head')companion.renderHead();
  paintPanels?.();frame();
  if(name==='bridge')restoreListening();
}
for(const b of document.querySelectorAll('.tabs button[data-page]'))b.addEventListener('click',()=>go(b.dataset.page));
$('maps-tab').onclick=()=>atlas?.maps();
const fleet=$('fleet-launch');
fleet.hidden=!window.RD01Documents;
fleet.onclick=e=>{if(e.isTrusted){companion.suspend();location.href='rd01://fleet-duel';}};
function showMode(m,behavior){
  if(m.value!==mode&&m.value==='under_way'&&page!=='vision')go('bridge');     // Bridge is the driving screen
  // The car going into Park (or, with no car link, the pilot confirming PARKED) is the droid's cue
  // to look behind the driver's door without being asked. Waking from sleep is not: nobody is getting out.
  if(!monitor&&!autoLook&&m.value!==mode&&m.value==='parked'&&mode==='under_way'&&modeSeen)setTimeout(()=>startDoor(true),0);
  modeSeen=true;
  mode=m.value;modeSource=m.source;
  if(mode!=='parked')trial?.abort();
  const name=behavior?.mode;
  const override=behavior?.active?name.toUpperCase()+' · ACTIVE':
    name==='desk'||name==='sentry'?name.toUpperCase():null;
  bridgeText('mode',override??(m.alert?'SENTRY ALERT':mode==='asleep'?'CAR ASLEEP · WATCHING':mode==='parked'?'PARKED':m.source==='car'?'UNDER WAY · AUTO':'UNDER WAY · TAP IF PARKED'));
  $('mode').classList.toggle('parked',mode==='parked');$('mode').classList.toggle('asleep',mode==='asleep');
}
let modeBusy=false;
async function requestMode(wanted,notify){
  const current=()=>mode==='parked'?'Parked.':mode==='under_way'?'Under way.':'Car asleep.';
  if(!view.online||!report)return notify('Droid link lost. Mode unknown.');
  if(modeBusy)return notify('Waiting for mode confirmation.');
  if(modeSource==='car')return notify('Mode follows the car. '+current());
  if(wanted===mode)return notify(current());
  modeBusy=true;$('mode').disabled=true;
  try{
    const r=await fetch('/api/station/mode',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({mode:wanted}),signal:AbortSignal.timeout(1200)});
    if(!r.ok)return notify('Mode change rejected.');
    const actual=await r.json();
    if(!view.online||!['parked','under_way','asleep'].includes(actual?.value))return notify('Mode change unconfirmed.');
    if(modeSource==='car'&&actual.source!=='car')return notify('Mode follows the car. '+current());
    showMode(actual);
    notify(actual.value===wanted?current():'Mode unchanged. '+current());
  }catch{notify('Mode change unconfirmed. Check the link.');}
  finally{modeBusy=false;$('mode').disabled=!view.online;}
}
$('mode').addEventListener('click',()=>requestMode(mode==='parked'?'under_way':'parked',say));

// ---- head dial ---------------------------------------------------------------------
function dialAngle(event){
  // Use the same centred coordinate system as the SVG, including its letterboxing.
  const transform=$('dial').getScreenCTM();
  if(!transform)return null;
  const {x,y}=new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse());
  const r=Math.hypot(x,y);
  if(!Number.isFinite(r))return null;
  if(r<120||r>250)return null;
  return (Math.round(norm(Math.atan2(x,-y)*180/Math.PI)/5)*5)%360;
}
$('dial').addEventListener('pointerup',e=>{const a=dialAngle(e);if(a!==null&&!companion.look(a))turn(a);});
// One tap from Bridge or Head. With no session yet, the companion starts one and homes first.
const LOOKS={left:270,front:0,right:90,rear:180};
for(const b of document.querySelectorAll('[data-look]'))b.addEventListener('click',e=>{
  e.stopPropagation();if(!companion.look(b.dataset.look))turn(LOOKS[b.dataset.look]);});
$('head-home').addEventListener('click',()=>{
  if(companion.look('front'))return;
  if(lease)command('RECOVER_CENTRE');else acquire();
});
function turn(deg){if($('centre').disabled||!lastControl?.actions?.yaw)return;sweep=null;command('YAW',deg*1000);}

// ---- control plumbing (same contract as the V2-firmware-01 page) --------------------
const requestId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
async function controlPost(route,body,{keepalive=false}={}){
  const r=await fetch('/api/control/'+route,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:keepalive?undefined:AbortSignal.timeout(800),keepalive});
  const data=await r.json();if(!r.ok)throw Error(data.error??'Request failed');return data;
}
let monitorKey;
function controls(c){
  if(monitor)c=null;
  lastControl=c;const owned=Boolean(lease&&c?.session_active&&!demo);
  // A real companion is always a monitor for these legacy simulator buttons.
  // Keep supervision in companion-ui live regardless of the current page.
  if(monitor){
    const key=[!!report?.companion,!!report?.companion?.active,companion.owned(),posting,
      !!pendingEnable,!!lease,!!sweep,!!report?.head_position?.commissioning,
      !!report?.status?.controller?.reference_valid,autoOff,demo].join('/');
    if(key===monitorKey)return;
    monitorKey=key;
  }else monitorKey=null;
  const a=$('acquire');a.disabled=posting||Boolean(pendingEnable)||demo||Boolean(lease)||!c?.can_acquire;
  a.classList.toggle('ready',Boolean(c?.can_acquire)&&!owned);a.classList.toggle('on',owned);
  $('acquire-sub').textContent=monitor?'Monitor only':pendingEnable||lease&&!c?.session_ready?'Enabling…':owned?'Controls active':c?.can_acquire?'Press to enable':'Waiting for the droid';
  $('release').disabled=posting||!owned;
  $('stop').disabled=demo||monitor;$('disable').disabled=demo||monitor;$('lamp-off-2').disabled=demo||monitor;$('lamp-off').disabled=demo||monitor;
  $('recover').disabled=posting||demo||!owned||!c?.actions?.recover;
  $('lamp-on').disabled=posting||demo||!owned||!c?.actions?.lamp||mode!=='parked';
  $('centre').disabled=posting||!owned||!c?.actions?.centre;
  $('sweep').disabled=posting||!owned||!c?.actions?.yaw;$('sweep').classList.toggle('on',Boolean(sweep));
  const can=owned&&Boolean(c?.actions?.yaw);
  const supervised=monitor&&report?.companion?.active;
  if(!report?.companion)bridgeText('dial-hint',can?'Tap any bearing':monitor&&report?.head_position?.commissioning?'Commissioning · monitor only':report?.status.controller?.reference_valid?autoOff?'Droid is off':'Getting ready':'Tap HOME to start');
  bridgeText('control-reason',supervised?'Supervised motion':monitor?'Live telemetry · controls unavailable':demo?'Demo: read only':owned?(c?.session_ready?'Controls held by this tablet':c?.reason??'Enabling…'):c?.reason??'Controls unavailable');
  $('l-session').textContent=supervised?'SUPERVISED':monitor?'MONITOR ONLY':owned?'ACTIVE · this tablet':c?.session_active?'ACTIVE · another client':'NOT HELD';
}
// Reconnecting restores telemetry only. A delayed response from a previous
// attempt cannot restore the tablet lease after Stop, hide or loss of link.
let autoOff=false,pendingEnable=null;
try{autoOff=localStorage.getItem('rd01-auto')==='off';}catch{}
function setAuto(on){autoOff=!on;try{localStorage.setItem('rd01-auto',on?'on':'off');}catch{}tellAuto();}
// The droid's computer needs the switch too: its sentry reaction can move the head without the tablet.
function tellAuto(){if(monitor)return;fetch('/api/station/auto',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({on:!autoOff}),signal:AbortSignal.timeout(800)}).catch(()=>{});}
function abandon(){resetLook();pendingEnable=null;const old=lease;lease=null;sweep=null;controls(lastControl);if(old)controlPost('release',{lease:old},{keepalive:true}).catch(()=>{});}
async function acquire(){
  if(lease||pendingEnable||posting||monitor||demo||document.hidden||!view.online||!lastControl?.can_acquire)return;
  const attempt=pendingEnable={};
  controls(lastControl);
  try{
    const r=await controlPost('acquire',{motion_enabled:true});
    if(attempt!==pendingEnable||document.hidden||!view.online||monitor){
      controlPost('release',{lease:r.lease},{keepalive:true}).catch(()=>{});
      return;
    }
    lease=r.lease;leaseCreated=r.server_mono_ms;setAuto(true);say('Checking controller before moving.');
  }catch(e){if(attempt===pendingEnable)say(e.message);}
  finally{if(attempt===pendingEnable){pendingEnable=null;controls(lastControl);}}
}
$('acquire').addEventListener('click',acquire);
$('release').addEventListener('click',()=>{setAuto(false);abandon();});
async function command(action,argument_mdeg=0,automatic=false){
  if(monitor){say('Monitor only. No command sent.');return;}
  if(!automatic){door=null;resetLook();}                    // any other request ends the door watch
  const independent=action==='STOP'||action==='DISABLE';
  if(independent){pendingEnable=null;lease=null;sweep=null;setAuto(false);}
  posting=true;controls(lastControl);say(`${action}: sent, waiting for the controller.`);
  try{const r=await controlPost('command',{lease:lease??undefined,request_id:requestId(),action,argument_mdeg});if(independent)haltUnacked=false;say(`Last request: ${action} · ${r.status}${r.detail?' · '+r.detail:''}`);}
  catch(e){if(independent)haltUnacked=true;say(e.message+' Check the report before another request.');}
  finally{posting=false;controls(lastControl);ackTag();}
}
function ackTag(){const n=$('status-right');if(haltUnacked)cell('status-right','STOP REQUESTED · NO ACK','noack');else if(n.className)n.className='';}
$('centre').addEventListener('click',()=>{sweep=null;command('CENTRE');});
// ---- door check --------------------------------------------------------------------
// Turns the head to look back along the driver's side, waits for fresh camera frames, says what it
// sees, then keeps watching until another request, Halt, lost controls or UNDER WAY.
// It runs on the DOOR CHECK button, and by itself when the pilot confirms PARKED. It can only turn
// the head while this tablet holds the controls (automatic unless the driver switched it off). It reports what is in view. It never says the door is safe to open.
// Automatic yaw is an explicit simulator exercise only. The physical
// monitor cannot arm it. Manual commands and loss of authority disarm it.
function resetLook(){
  autoLook=false;lastCue=null;
  $('sim-watch').textContent='SIM AUTO LOOK · OFF';
}
$('sim-watch').addEventListener('click',()=>{
  if(autoLook){resetLook();return;}
  if(!simulation||monitor||!lease||!view.online||$('sim-watch').disabled)return;
  autoLook=true;$('sim-watch').textContent='SIM AUTO LOOK · ON';
});
const roadWatch=new RoadWatch(),personAlert=new PersonAlert();
function showPerson({text='',side=''}={}){
  const e=$('person-alert');bridgeText('person-alert',text);
  if(e.dataset.side!==side)e.dataset.side=side;
  hide(e,!text||standby);
}
function updateWatch(r,c,items,advisory,rtt){
  const cue=watchCue(r.car,simulation&&r.simulation===true);
  const trusted=view.yaw!==null&&c?.state==='READY';
  // A picture acquired while turning cannot confirm the new view.
  if(!trusted)readySince=null;
  else if(readySince===null)readySince=r.generated_mono_ms;
  const {line,speech:road}=roadWatch.update(r,items,rtt,simulation);
  const person=personAlert.update(r,roadWatch.view);
  showPerson(person);
  // One voice for one person: a turn uses the alert, reverse keeps its own line.
  const speech=person.speech||(roadWatch.view?.side!=='rear'&&road.startsWith('person')?'':road);
  if(speech&&!advisory&&!document.hidden&&!standby&&!commandPending&&!r.sentry&&soundOn&&voice&&
     performance.now()>calledUntil&&performance.now()-lastCueSpeech>5000){
    if(person.speech)personAlert.announced(person.side);else roadWatch.announced(speech);
    lastCueSpeech=performance.now();holdMic(1800);voice.say(cap(speech)+'.');
  }
  watchText=line;
  bridgeText('watch-cue',watchText||(r.car?.values_assumed&&!simulation?
    'Vehicle signals unverified':'Waiting for a fresh driving cue'));
  const sim=simulation&&r.simulation===true&&!monitor&&!demo&&r.car?.simulated===true;
  hide($('sim-watch'),!sim);
  const armed=sim&&lease&&r.status.control?.session_active&&modeSource==='car'&&
    !advisory&&!document.hidden&&!r.sentry&&!sweep&&!door&&
    !game?.active()&&r.car?.link==='ok'&&Number.isFinite(r.car.age_ms)&&
    r.car.age_ms>=0&&r.car.age_ms<=1500&&view.yaw!==null;
  $('sim-watch').toggleAttribute('disabled',!armed||(!autoLook&&!trusted));
  if(!armed){if(autoLook)resetLook();return;}
  if(!cue&&!vehicleUI.preparing()){
    if(autoLook&&lastCue!==null&&trusted&&!posting&&lastControl?.actions?.yaw){
      lastCue=null;command('YAW',0,true);
    }
    return;
  }
  // Only the explicitly armed simulator above can exercise proposed bearings.
  const target=vehicleUI.preview();
  if(!autoLook||target===null||lastCue===target||posting||!trusted||!lastControl?.actions?.yaw)return;
  lastCue=target;
  if(Math.abs((view.yaw-target+540)%360-180)>1)command('YAW',target*1000,true);
}
const DRIVER_SIDE='left';                                  // ASSUMED left-hand-drive car
const DOOR_BEARING=DRIVER_SIDE==='left'?210:150;           // rear, 30 degrees toward the driver's side
let door=null,doorHintUntil=0,modeSeen=false,modeSource='default';
function startDoor(automatic=false){
  if(!lease||!lastControl?.actions?.yaw){doorHintUntil=performance.now()+7000;if(!automatic)say('Door check needs the head homed and switched on.');return;}
  sweep=null;door={phase:'turning',settleUntil:0};command('YAW',DOOR_BEARING*1000,true);
}
$('door').addEventListener('click',()=>{if(companion.look(DOOR_BEARING))return;if(door){door=null;controls(lastControl);}else startDoor(false);});
/** Returns [mood, line] while the door check is active, else null. */
function runDoor(control,c,obs){
  if(!door){return performance.now()<doorHintUntil?['notice',autoOff?'I am switched off. Turn me on and I will watch your door.':'I am not ready to watch your door yet.']:null;}
  if(posting)return ['info','Looking behind your door.'];
  const op=control?.operation;
  if(!lease||!c||!op||op.action!=='YAW'||op.argument_mdeg!==DOOR_BEARING*1000){door=null;return null;}
  if(door.phase==='turning'){
    if(op.status==='completed'){door.phase='settling';door.settleUntil=performance.now()+1300;}   // three fresh frames at 5 per second
    else if(!['awaiting-ack','accepted'].includes(op.status)){door=null;return ['notice','I could not finish the door check.'];}
    return ['info','Looking behind your door.'];
  }
  if(door.phase==='settling'){if(performance.now()<door.settleUntil)return ['info','Looking behind your door.'];door.phase='watching';}
  if(report?.status.camera.status!=='observing')return ['notice','I cannot see behind your door: no camera view.'];
  const seen=obs.find(o=>WARM.has(o.name))??obs[0];
  return seen?['alert',`${cap(seen.name)} behind your door.`]:['ok','Nothing seen behind your door. Check your mirror too.'];
}
// ---- car link ----------------------------------------------------------------------
// The droid's computer owns the Bluetooth link to the OBD dongle; this page only asks it to
// search, pair, forget or test, and shows what it reports. Read only towards the car.
const LINKS={not_set_up:['none','NOT SET UP'],connecting:['hold','CONNECTING'],ok:['','CONNECTED'],car_asleep:['hold','CAR ASLEEP'],no_dongle:['bad','DONGLE NOT FOUND'],paused:['hold','PAUSED'],unavailable:['none','NO CAR LINK']};
const plural=(n,name)=>n===1?`1 ${name}`:`${n} ${name==='person'?'people':name+'s'}`;
let carBusy=false,carView='',wake=null,wakeSaid=null;
async function carPost(action,address){
  if(carBusy)return;carBusy=true;carView=action;showCar(report?.car);
  try{const r=await fetch('/api/station/car',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({action,address}),signal:AbortSignal.timeout(action==='pair'?50000:action==='search'?35000:20000)});
    const data=await r.json();if(!r.ok)throw Error(data.error??'Request failed');if(report)report.car=data;carNote='';}
  catch(e){carNote=e.message;}
  finally{carBusy=false;showCar(report?.car);}
}
let carNote='';
$('car-search').addEventListener('click',()=>carPost('search'));
$('car-test').addEventListener('click',()=>carPost('test'));
let forgetTimer=null;
function cancelForget(){clearTimeout(forgetTimer);forgetTimer=null;$('car-forget').textContent='FORGET';}
$('car-forget').addEventListener('click',()=>{
  if(forgetTimer){cancelForget();carPost('forget');return;}
  $('car-forget').textContent='CONFIRM?';forgetTimer=setTimeout(cancelForget,4000);
});
function showCar(car){
  const none=!car||car.link==='unavailable',[tone,word]=LINKS[car?.link]??LINKS.unavailable;
  $('car-data').hidden=$('car-details').hidden=!car?.dongle;
  $('car-setup').hidden=Boolean(car?.dongle);
  $('car-setup').textContent=none?'Car connection unavailable.':'No dongle paired. Mode is set manually on the tablet.';
  $('car-test').hidden=$('car-forget').hidden=!car?.dongle;
  $('car-buttons').classList.toggle('single',!car?.dongle);
  const st=$('car-state');st.textContent=car?.state?car.state.toUpperCase():word;st.className='pill '+(car?.state?(car.state==='asleep'?'hold':''):tone||'none');
  cell('car-gear',car?.gear??'—');cell('car-speed',car?.speed_kph==null?'—':`${Math.round(car.speed_kph)} km/h`);
  cell('car-door',car?.driver_door_open==null?'—':car.driver_door_open?'OPEN':'closed',car?.driver_door_open?'bad':'');
  cell('car-locked',car?.locked==null?'—':car.locked?'yes':'no');
  $('car-link').textContent=word;cell('car-dongle',car?.dongle?.name??'none paired');cell('car-bt',word,tone==='bad'?'bad':'');
  $('car-search').disabled=carBusy||none||demo;$('car-test').disabled=carBusy||none||demo||!car.dongle;$('car-forget').disabled=carBusy||none||demo||!car.dongle;
  if(carView==='pair'&&car?.dongle)carNote='';
  $('car-hint').textContent=carBusy?({search:'Searching…',pair:'Pairing…',test:'Testing…',forget:'Forgetting…'})[carView]:carNote||(none?'This droid has no car link.':car.error&&car.link==='no_dongle'?car.error+'.':!car.dongle?'Press the adapter pairing button, then SEARCH. Choose Classic Android.':car.link==='car_asleep'?'Dongle answers. The car is asleep.':'Read only · Verify all signals on the car before use.');
  const rows=[];
  if(!none&&carView==='test'&&car.test)for(const s of car.test.steps){const li=document.createElement('li'),b=document.createElement('b'),t=document.createElement('span');li.className=s.ok?'ok':'fail';b.textContent=s.name;t.textContent=s.detail;li.append(b,t);rows.push(li);}
  else if(!none&&!car.dongle)for(const d of car.found??[]){const li=document.createElement('li'),b=document.createElement('b'),t=document.createElement('span'),btn=document.createElement('button');
    b.textContent=d.name;t.textContent=d.address;btn.type='button';btn.className='btn';btn.textContent='PAIR';btn.disabled=carBusy;btn.addEventListener('click',()=>carPost('pair',d.address));li.append(b,t,btn);rows.push(li);}
  $('car-list').replaceChildren(...rows);
}
function showWatch(w){
  const tally=new Map();for(const s of w?.sightings??[])if(s.change!=='left')tally.set(s.name,(tally.get(s.name)??0)+1);
  $('watch-sum').textContent=!w?'':w.to_wall_ms===null?`watching · ${w.count} events`:`last sleep · ${w.count} events`;
  $('watch-list').replaceChildren(...(w?.sightings??[]).slice(-5).reverse().map(s=>{const li=document.createElement('li'),b=document.createElement('b');b.textContent=new Date(s.wall_ms).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});li.append(b,cap(s.name)+(s.change==='left'?' left view':'')+(s.bearing_deg==null?'':' '+sector(s.bearing_deg)));return li;}));
  // Tell the driver once, when the car wakes, what came near while it slept.
  if(w&&w.to_wall_ms!==null&&wakeSaid!==w.from_wall_ms){
    const alerts=[...new Set(w.sightings.filter(s=>s.alert).map(s=>s.name))],near=[...tally].filter(([n])=>!alerts.includes(n)).map(([n,c])=>plural(c,n)).join(', ');
    if(wakeSaid!==null||modeSeenAsleep)wake={until:performance.now()+12000,line:alerts.length?['alert',`${w.sightings.filter(s=>s.alert).length===1?'1 sentry alert':w.sightings.filter(s=>s.alert).length+' sentry alerts'} while the car slept. See Vehicle, then adapter setup.`]:near?['notice',`Seen while the car slept: ${near}.`]:['ok','No appearances recorded while the car slept.']};
    wakeSaid=w.from_wall_ms;
  }
  if(w&&w.to_wall_ms===null)modeSeenAsleep=true;
}
let modeSeenAsleep=false;
/** Returns [mood, line] for the car's own messages, else null. */
let sentryKey='';
function carLine(){
  const a=report?.sentry;
  if(a)return ['alert',a.source?`Sentry alert: ${a.source} open.`:'Sentry alert: the car woke while locked.'];
  if(mode==='asleep')return ['info','The car is asleep. I am keeping watch.'];
  if(watchText)return ['notice',watchText];
  if(wake&&performance.now()<wake.until)return wake.line;
  return null;
}
$('recover').addEventListener('click',()=>{sweep=null;command('RECOVER_CENTRE');});
$('lamp-on').addEventListener('click',()=>command('LAMP',1000));
$('lamp-off').addEventListener('click',()=>command('LAMP',0));
$('lamp-off-2').addEventListener('click',()=>command('LAMP',0));
$('stop').addEventListener('click',()=>command('STOP'));
$('disable').addEventListener('click',()=>command('DISABLE'));
// Look around: one turn in four stops, each sent only after the controller reported the last one reached.
$('sweep').addEventListener('click',()=>{if(sweep){sweep=null;controls(lastControl);return;}sweep={stops:[90,180,270,0],index:0,waitUntil:0,sent:false};controls(lastControl);});
function runSweep(c){
  if(!sweep)return;
  if(!lease||!c?.actions?.yaw){sweep=null;return;}
  const op=c.operation,deg=sweep.stops[sweep.index];
  if(!sweep.sent){if(posting||performance.now()<sweep.waitUntil)return;sweep.sent=true;command('YAW',deg*1000);return;}
  if(!op||op.action!=='YAW'||op.argument_mdeg!==deg*1000)return;
  if(op.status==='completed'){sweep.index++;sweep.sent=false;sweep.waitUntil=performance.now()+1500;if(sweep.index>=sweep.stops.length)sweep=null;}
  else if(!['awaiting-ack','accepted'].includes(op.status))sweep=null;
}
async function renewControls(){
  if(!lease||renewing||document.hidden)return;renewing=true;const active=lease;
  try{await controlPost('renew',{lease:active});}
  catch(e){if(lease===active){resetLook();lease=null;sweep=null;say('Control session ended: '+e.message);controls(lastControl);}}
  finally{renewing=false;}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){trial?.abort();abandon();snapshotGeneration++;leaveSurface();stream?.abort();clearSnapshot();}else{pollSnapshot();if(!view.online)poll();}});
window.addEventListener('pagehide',abandon);

// ---- display -----------------------------------------------------------------------
// ---- droid voice -------------------------------------------------------------------
// RD01 talks in short lines plus synthesised droid tones played by the tablet. No recorded audio.
// Tones need one touch on the screen first (browser rule). The wave follows the real audio signal.
let game=null,audio=null,analyser=null,soundOn=localStorage.getItem('rd01-sound')!=='off',speakingUntil=0,lastLine='',lastSoundAt=-Infinity;
const heard=new Map(),spoken=[],bars=[],samples=new Uint8Array(256);
for(let i=0;i<32;i++){const b=document.createElement('i');$('wave').append(b);bars.push(b);}
function unlock(){
  if(audio){if(audio.state!=='running')audio.resume();return;}
  try{audio=new AudioContext();analyser=audio.createAnalyser();analyser.fftSize=256;analyser.connect(audio.destination);}catch{audio=null;}
}
addEventListener('pointerdown',unlock,{capture:true});
// Droid voice synthesiser. Every sound is generated here from oscillators; no audio files are used.
// A line of text always produces the same phrase (the random choices are seeded from the text), so
// the droid sounds like it is saying something rather than playing a jingle. The mood sets the shape:
//   info    curious chatter: quick blips jumping around, ending on a rising whistle
//   ok      short and pleased: a few rising blips and a bright upward whistle
//   notice  "look at this": two attention whistles, then a few blips
//   alert   low and urgent: two falling buzzes and two sharp high blips
// The random-note blip run is the idea used by delimitry/r2d2_sound (MIT); this code is written new.
function seeded(text){let h=2166136261;for(const ch of text)h=Math.imul(h^ch.codePointAt(0),16777619);return ()=>{h^=h<<13;h^=h>>>17;h^=h<<5;return (h>>>0)/4294967296;};}
const playingTones=new Set();
let alertUntil=0;
function tone(t,len,{type='sine',from,to=from,level=.2,vibrato=0,vibratoHz=28,fm=0,fmHz=60,am=0}){
  const o=audio.createOscillator(),g=audio.createGain();o.type=type;
  o.frequency.setValueAtTime(from,t);if(to!==from)o.frequency.exponentialRampToValueAtTime(to,t+len);
  const extras=[];
  const wobble=(hz,depth,target)=>{const l=audio.createOscillator(),lg=audio.createGain();l.frequency.value=hz;lg.gain.value=depth;l.connect(lg).connect(target);l.start(t);l.stop(t+len+.03);extras.push(l);};
  if(vibrato)wobble(vibratoHz,from*vibrato,o.frequency);
  if(fm)wobble(fmHz,from*fm,o.frequency);
  g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(level,t+Math.min(.006,len/4));g.gain.setValueAtTime(level,t+len-Math.min(.012,len/3));g.gain.linearRampToValueAtTime(0,t+len);
  if(am)wobble(am,level*.6,g.gain);
  o.connect(g).connect(analyser);o.start(t);o.stop(t+len+.03);
  playingTones.add(o);o.onended=()=>playingTones.delete(o);
}
const SCALE=Array.from({length:30},(_,i)=>520*2**(i/11));          // 520 Hz to about 3.2 kHz in uneven, non-musical steps
function chirp(kind,text=kind){
  if(!audio||!soundOn||audio.state!=='running')return 0;
  const r=seeded(kind+text),pick=(lo,hi)=>SCALE[lo+Math.floor(r()*(hi-lo))];let t=audio.currentTime+.03;
  const blip=(lo,hi,level=.17)=>{const f=pick(lo,hi),len=.04+r()*.05;tone(t,len,{from:f,to:f*(r()<.3?(r()<.5?1.25:.8):1),level});tone(t,len,{from:f*2.01,level:level*.18});t+=len+(r()<.2?.05:.012);};
  const whistle=(from,to,len,level=.18)=>{tone(t,len,{from,to,level,vibrato:.025});t+=len+.03;};
  const warble=(f,len)=>{tone(t,len,{from:f,to:f*1.1,level:.15,fm:.35,fmHz:45+r()*40});t+=len+.02;};
  const buzz=(from,to,len)=>{tone(t,len,{type:'sawtooth',from,to,level:.11,am:55});tone(t,len,{type:'square',from:from/2,to:to/2,level:.05});t+=len+.05;};
  if(kind==='wake')whistle(1100,2400,.045,.045);
  else if(kind==='info'){const n=5+Math.floor(r()*5);for(let i=0;i<n;i++){if(r()<.18)warble(pick(4,14),.07+r()*.05);else blip(4,26);}whistle(pick(8,14),pick(18,26),.11+r()*.06);}
  else if(kind==='ok'){for(let i=0;i<3;i++)blip(6+i*5,11+i*5);whistle(1100,2600,.16,.2);}
  else if(kind==='notice'){whistle(900,2300,.13,.2);whistle(2300,1300,.1,.2);t+=.04;for(let i=0;i<3;i++)blip(12,24);}
  else{buzz(420,190,.2);buzz(380,150,.26);blip(22,28,.2);blip(22,28,.2);}
  const length=(t-audio.currentTime)*1000;
  if(kind==='alert')alertUntil=performance.now()+length;
  return length;
}
function speak(kind,text,spokenReply=false){
  if(text===lastLine)return;
  lastLine=text;const now=performance.now();
  for(const id of ['msg-head','msg-vision'])$(id).textContent='RD01: '+text;
  $('comms').className='comms '+kind;react(kind==='alert'?-1:1);
  // A line that keeps coming back (a detection flickering) is shown but not sounded or logged again for 15 s.
  if(now-(heard.get(text)??-Infinity)<15000)return;
  for(const [line,at] of heard)if(now-at>=15000)heard.delete(line);
  heard.set(text,now);spoken.unshift({time:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}),text});spoken.splice(3);
  $('comms-log').replaceChildren(...spoken.slice(1).map(e=>{const li=document.createElement('li'),b=document.createElement('b');b.textContent=e.time;li.append(b,e.text);return li;}));
  if(spokenReply)return;
  // A changing camera report must not mask a question, steal the waveform
  // or close the microphone while the pilot is speaking in Desk mode.
  if(kind!=='alert'&&(commandPending||now<Math.max(calledUntil,replyUntil,speakingUntil)||
      (voiceOn&&voice&&report?.companion?.mode==='desk')||game?.active()||report?.companion?.mode==='sentry'||
      report?.companion?.state==='asleep'||report?.companion?.active))return;
  if(kind==='alert'||now-lastSoundAt>1200){lastSoundAt=now;const ms=chirp(kind,text);speakingUntil=Math.max(speakingUntil,now+Math.max(700,ms));holdMic(ms);}
}
function wave(){
  const now=performance.now(),talking=now<speakingUntil,live=talking&&audio?.state==='running'&&soundOn;
  if(page!=='bridge'||(!talking&&!waveActive))return;
  waveActive=talking;
  if(live)analyser.getByteTimeDomainData(samples);
  bars.forEach((b,i)=>{const v=!talking?.06:live?Math.abs(samples[i*8]-128)/128*4:.25+.2*Math.sin(now/70+i*1.9);b.style.transform=`scaleY(${Math.min(1,Math.max(.06,v)).toFixed(2)})`;});
}
function showSound(){$('sound').lastElementChild.textContent=soundOn?'SOUND ON':'SOUND OFF';$('sound').classList.toggle('off',!soundOn);}
$('sound').addEventListener('click',()=>{soundOn=!soundOn;if(!soundOn){cancelClassic();voice?.cancelReply?.();}localStorage.setItem('rd01-sound',soundOn?'on':'off');showSound();if(soundOn){unlock();setTimeout(()=>{speakingUntil=performance.now()+Math.max(500,chirp('ok'));},60);}});
showSound();
for(const b of document.querySelectorAll('[data-tone]'))b.addEventListener('click',()=>{unlock();setTimeout(()=>{speakingUntil=performance.now()+Math.max(500,chirp(b.dataset.tone,'test '+Math.random()));},60);});
// ---- in-cabin voice (only inside the tablet app) ------------------------------------
// Voice is on unless the driver turns it off (VOICE chip, remembered on this tablet). The tablet app
// listens offline for a short phrase list and hands each phrase here with how sure it is. Each phrase
// only presses a button this page already has, so voice follows the screen's rules: a turn needs the
// controls, Stop requires a control-capable endpoint, and there is no way to switch the droid on by voice. Phrases the
// recogniser is not sure of are ignored without a word, so cabin chatter does not make it talk.
// A command only counts after the droid's name, "droid", "RD" or "RD01": in one breath ("RD, look left"),
// or the name alone, a chirp back, and then the command within 5 seconds.
const voice=window.RD01Voice??null,VOICE_SURE=.8;
let voiceOn=true,micState='starting';try{voiceOn=localStorage.getItem('rd01-voice')!=='off';}catch{}
function restoreListening(){
  if(!voice||!voiceOn||standby||economy||document.hidden||micState==='starting')return;
  if(voice.state()==='off'){showVoice('starting');voice.listen(true);}
}
function showVoice(state){
  micState=state;
  const t=$('talk');
  t.setAttribute('aria-pressed',String(voiceOn));
  t.setAttribute('aria-label',voiceOn?'Mute microphone':'Enable microphone');
  if((standby||economy)&&voiceOn){t.lastElementChild.textContent='MIC PAUSED';t.classList.add('off');t.classList.remove('listening');return;}
  t.lastElementChild.textContent=state==='listening'?'MIC ON':state==='starting'?'MIC …':'MIC OFF';t.classList.toggle('off',state==='off');t.classList.toggle('listening',state==='listening');}
if(voice){
  $('talk').hidden=false;voice.listen(voiceOn);showVoice(voice.state()==='listening'?'listening':voiceOn?'starting':'off');
  $('talk').addEventListener('click',()=>{
    if(standby){wakeByTouch();if(voiceOn)return;}
    voiceOn=!voiceOn;if(!voiceOn)closeCommand();try{localStorage.setItem('rd01-voice',voiceOn?'on':'off');}catch{}voice.listen(voiceOn);showVoice(voiceOn?'starting':'off');bridgeComms();});
}
// The droid's own sounds pause the microphone, so it never answers itself.
function holdMic(ms){if(ms>0)voice?.hold(Math.round(ms)+400);}
// Give replies time to be read even when fresh station reports arrive.
let lastReply='',replyUntil=0,bridgeWarning='',bridgeUpdate='';
function bridgeText(id,value){
  const node=$(id);
  if(node.textContent!==value)node.textContent=value;
}
let linkDisplayAt=-Infinity;
function bridgeClock(){
  bridgeText('pilot-time',new Date().toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}));
}
const followUp=new FollowUp();
function bridgeComms(){
  if(page!=='bridge')return;
  const now=performance.now(),issue=vehicleUI?.issue(),prompt=!bridgeWarning&&!issue&&atlas?.prompt();
  const listening=now<calledUntil&&voiceOn&&!standby;
  const missed=calledUntil>0&&!listening&&voiceOn&&!standby&&now<calledUntil+3000;
  const response=now<replyUntil&&lastReply;
  const guidance=regional?.summary()?.instruction;
  const message=bridgeWarning||issue||prompt||(listening?'Go ahead.':missed?'I didn’t catch that. Try again.':response)||guidance||bridgeUpdate||'Waiting for the droid.';
  const topic=bridgeWarning||issue?'ALERT':prompt?'TRIP':listening||missed?'VOICE':response?'REPLY':guidance?'NAVIGATION':'COMMS';
  bridgeText('comms-topic',topic);
  bridgeText('msg-bridge',message);
  $('comms').classList.toggle('urgent',!!(bridgeWarning||issue));
  $('msg-bridge').classList.toggle('long',message.length>55);
  hide($('pilot-yes'),!prompt);hide($('pilot-no'),!prompt);
  hide($('pilot-call'),!voice||!!prompt);
  $('pilot-call').disabled=false;
  const callLabel=standby?'Tap to wake':!voiceOn?'Enable microphone':commandPending?'Opening mic…':
    micState==='off'?'Retry microphone':micState==='starting'?'Starting mic…':listening?'Listening…':'Say “Droid” or tap';
  const call=$('pilot-call').querySelector('span');
  if(call.textContent!==callLabel)call.textContent=callLabel;
  hide($('pilot-repeat'),!!prompt||!!bridgeWarning||(!response&&!guidance));
}
function reply(text){
  closeCommand();lastReply=text;replyUntil=performance.now()+Math.max(8500,text.length*95);
  say(text,true);speak('info',text,!!voice);bridgeComms();
  if(soundOn&&voice){holdMic(Math.max(0,speakingUntil-performance.now()));voice.say(text);}
}
// Tapping Talk opens the same short local command window as the wake word.
// It has no motor authority and does not initiate a wake movement.
$('pilot-call').onclick=()=>{
  if(!voice||standby)return;
  if(!voiceOn){$('talk').click();return;}
  if(voice.state()!=='listening'){restoreListening();say('Starting microphone.');return;}
  react();openCommand(false);
};
$('read-heading').onclick=$('read-state').onclick=()=>go('head');
$('read-aux').onclick=()=>go($('aux-title').textContent==='TARGET'?'head':'health');
$('pilot-seen').onclick=()=>{unlock();reply(seen());};
$('pilot-status').onclick=()=>{unlock();reply(answerStatus('status'));};
function repeatable(){
  return (performance.now()<replyUntil&&lastReply)||regional?.summary()?.instruction||lastReply;
}
$('pilot-repeat').onclick=()=>{const phrase=repeatable();if(phrase){unlock();reply(phrase);}};
$('pilot-yes').onclick=()=>atlas?.answer('yes');
$('pilot-no').onclick=()=>atlas?.answer('not now');
function press(id,done,why){const b=$(id);if(!b||b.disabled){reply(why);return;}b.click();reply(done);}
const LOOK={left:270,right:90,ahead:0,forward:0,front:0,behind:180,back:180};
const scene=new SceneMemory(),discoveries=new Discoveries({getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)});
let visionMode='road',collectionSize=-1,clearUntil=0;
function catalogue(){
  const size=discoveries.items.size;
  if(size===collectionSize)return;
  collectionSize=size;
  bridgeText('scene-count',size+' / '+categories.length);
  const ordered=[...discoveries.items].reverse().concat(categories.filter(n=>!discoveries.items.has(n)));
  $('scene-names').replaceChildren(...ordered.map(n=>{
    const item=document.createElement('li');
    item.textContent=cap(n);
    item.classList.toggle('found',discoveries.items.has(n));return item;
  }));
}
function selectView(mode){
  const collection=mode==='collection';
  if(!collection)visionMode=mode;
  for(const b of document.querySelectorAll('[data-scene]'))b.setAttribute('aria-pressed',String(b.dataset.scene===mode));
  $('p-vision').classList.toggle('catalogue-open',collection);
  $('scene-catalogue').hidden=!collection;
  if(collection)$('scene-names').scrollTop=0;
  $('v-list').hidden=collection;
  if(collection)catalogue();
  if(page==='vision')nativeBoxes();
}
for(const b of document.querySelectorAll('[data-scene]'))b.onclick=()=>selectView(b.dataset.scene);
$('scene-clear').onclick=()=>{
  if(performance.now()<clearUntil){
    discoveries.clear();catalogue();clearUntil=0;bridgeText('scene-clear','Reset');return;
  }
  clearUntil=performance.now()+4000;bridgeText('scene-clear','Confirm reset');
  setTimeout(()=>{if(performance.now()>=clearUntil)bridgeText('scene-clear','Reset')},4050);
};
function seen(){
  if(!view.online||!report)return 'Droid link lost.';
  const elapsed=performance.now()-lastSuccess+lastRtt/2;
  return scene.describe(report,report.generated_mono_ms+elapsed,r=>describeScene(r,elapsed,readySince));
}
const PAGES={camera:'vision',vision:'vision',bridge:'bridge',head:'head',health:'health',link:'link',car:'vehicle',play:'game'};
function answerStatus(question){
  if(!view.online||!report||performance.now()-lastSuccess>=1500)return 'Droid link lost.';
  const c=report.status.controller;
  if(!c)return 'Droid connected. No head controller reports.';
  const link=report?.companion?.active?'Connected. Head motion active.':report?.companion?.available?'Connected. Head motion off.':monitor?'Connected. Monitor only.':'Droid and controller connected.';
  if(question==='are you connected')return link;
  const heading=view.yaw===null?'Heading unverified.':'Facing '+bearing(view.yaw).toLowerCase().replace('°',' degrees')+'.';
  if(question==='where are you facing')return heading;
  if(c.faults.length)return link+' Controller fault. Check Health.';
  return link+' '+(hasPicture?'Camera live. ':'No live picture. ')+heading;
}
const HELP={
  vehicle:'Say show power, show tire pressure, next page, run diagnostics, or return to bridge.',
  bridge:'Say show vehicle, system check, or show camera.',head:'Ask where are you facing, or say show health.',
  vision:'Ask what do you see, or say show bridge.',health:'Say status or show link.',
  link:'Ask are you connected, or say show bridge.',car:'Say show health or show camera.',
  game:'Say show atlas, trip points, start trivia or start game while parked.'
};
$('test-speech').hidden=!voice;
$('voice-settings').hidden=!window.RD01Documents;
$('voice-settings').addEventListener('click',e=>{if(e.isTrusted)location.href='rd01://settings';});
$('test-speech').addEventListener('click',()=>{
  if(!soundOn){say('Turn sound on to hear the speech test.');return;}
  unlock();reply('R D zero one. Speech test complete.');
});
const companion=attachCompanion({
  vehicleStart:()=>!!installed&&document.documentElement.dataset.localDrive!=='yes'&&infoReady&&
    monitor&&hasPicture&&performance.now()-pictureAt<1500&&!haltUnacked,
  paired:()=>token,blocked:()=>page==='game'||!!game?.active()||standby||outage||demo||simulation,
  say,reply,react,greet:text=>{
    say(text);
    if(soundOn&&!commandPending&&performance.now()>Math.max(calledUntil,speakingUntil,replyUntil)&&performance.now()-lastSoundAt>1200){
      lastSoundAt=performance.now();
      const ms=chirp('ok',text);speakingUntil=lastSoundAt+ms;holdMic(ms);
    }
  }
});
function onPhrase(text){
  const following=text==='what about now';
  text=followUp.ask(text,performance.now());
  if(!text){reply('Ask me what to check again.');return;}
  if(vehicleUI?.handle(text,following))return;
  const vehicleReply=vehicleUI?.answer(text);
  if(vehicleReply){reply(vehicleReply);return;}
  if(text==='how was my last trip'){reply(tripReport(atlas.lastTrip()));return;}
  if(text==='why that route'){reply(atlas.explanation()||'No active trip suggestion.');return;}
  if(text==='what time is it'||text==='tell me the time'){
    const now=new Date().toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
    reply('It’s '+now+'.');return;
  }
  const sceneReply=scene.answer(text,(report?.generated_mono_ms??0)+performance.now()-lastSuccess+lastRtt/2);
  if(sceneReply!==null){reply(sceneReply);return;}
  if(text==='discovery status'){reply('You have discovered '+discoveries.items.size+' of '+categories.length+' categories.');return;}
  const modeName={'show all objects':'all','show road objects':'road','show discoveries':'collection'}[text];
  if(typeof modeName==='string'){go('vision');selectView(modeName);reply('Showing '+text.slice(5)+'.');return;}
  if(companion.phrase(text))return;
  if(atlas?.phrase(text))return;
  if(game?.phrase(text)){if(game.active())go('game');return;}
  if(text==='watch status'){reply(watchText||'No verified driving cue.');return;}
  if(text==='link history'){reply(log.rows.at(-1)?.text||'No tablet events yet.');return;}
  if(text==='status'||text==='are you connected'||text==='where are you facing'){reply(answerStatus(text));return;}
  if(text==='repeat'||text==='repeat that'){reply(repeatable()||'No previous reply.');return;}
  if(text==='help'||text==='what can you do'){reply(HELP[page]);return;}
  if(text.startsWith('show ')&&Object.hasOwn(PAGES,text.slice(5))){
    const next=PAGES[text.slice(5)];
    go(next);reply('Showing '+NAMES[next].toLowerCase()+'.');return;
  }
  const t=/^turn (left|right) (thirty|forty five|ninety)$/.exec(text);
  if(t||text==='turn around'){
    const by=t?{thirty:30,'forty five':45,ninety:90}[t[2]]*(t[1]==='left'?-1:1):180;
    if(view.yaw===null||$('centre').disabled||!lastControl?.actions?.yaw){reply(autoOff?'I am switched off.':'I cannot turn yet.');return;}
    turn(((Math.round((view.yaw+by)/5)*5)%360+360)%360);reply(t?`Turning ${t[1]} ${t[2]}.`:'Turning around.');return;}
  if(text==='stop'||text==='halt'){
    if(monitor){reply('Monitor only. I cannot stop the head from this tablet.');return;}
    press('stop','Stop requested.','Stop unavailable on this screen.');return;
  }
  const look=/^look (\w+)$/.exec(text);
  if(look&&LOOK[look[1]]!==undefined){
    if(!$('centre').disabled&&lastControl?.actions?.yaw){turn(LOOK[look[1]]);reply(`Looking ${look[1]}.`);}
    else reply(autoOff?'I am switched off.':'I cannot turn yet.');return;}
  if(text==='check the door'||text==='door check'){if(monitor){reply('Door check needs head controls. This tablet is monitoring.');return;}if(door){reply('Already watching your door.');return;}startDoor(false);if(door)reply('Checking your door.');else reply('I cannot check the door yet.');return;}
  if(text==='what do you see'){reply(seen());return;}
  if(text==='quiet'||text==='sound off'){if(soundOn){reply('Going quiet.');setTimeout(()=>{if(soundOn)$('sound').click();},2500);}return;}
  if(text==='sound on'){if(!soundOn)$('sound').click();reply('Sound on.');return;}
  if(text==='parked'||text==='we are parked'){requestMode('parked',reply);return;}
  if(text==='driving'||text==='we are driving'){requestMode('under_way',reply);return;}
}
const NAME=/^(droid|r d (?:zero|oh) one|r d)\b ?/,CALLED_MS=5000;let calledUntil=0;
let commandSeq=0,commandPending=0,commandTimer;
function closeCommand(){
  clearTimeout(commandTimer);commandPending=0;calledUntil=0;
}
function commandReady(id){
  if(!commandPending||id!==commandPending||standby||!voiceOn||document.hidden)return;
  closeCommand();calledUntil=performance.now()+CALLED_MS;bridgeComms();
}
function openCommand(wake){
  // A previous reply is still available to “repeat”, but must not look
  // like the answer to a new request if recognition times out.
  closeCommand();replyUntil=0;unlock();cancelClassic();
  const id=commandPending=++commandSeq;
  // A quick second command can arrive during the previous greeting. Cut its
  // queued tones so the animation timer cannot delay recording. Let alerts finish.
  if(performance.now()>=alertUntil){
    for(const oscillator of playingTones)oscillator.stop();
    playingTones.clear();
    speakingUntil=0;
  }
  const ms=wake&&soundOn?chirp('wake'):0;
  speakingUntil=Math.max(speakingUntil,performance.now()+ms);
  // A spoken wake is itself a final result from an already live mic.
  // Resetting Vosk or muting it for the chirp loses the following syllables.
  // A tap still interrupts playback and waits for the native recorder.
  if(wake){commandReady(id);return;}
  const guard=Math.max(ms,speakingUntil-performance.now());
  if(!voice?.openCommand){
    if(guard>0)holdMic(guard);
    commandReady(id);return;
  }
  bridgeComms();
  commandTimer=setTimeout(()=>{
    if(commandPending===id){closeCommand();bridgeComms();say('Microphone busy. Try Talk again.');}
  },2200);
  voice.openCommand(id,guard>0?Math.ceil(guard)+100:0);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeCommand();});
window.rd01Voice=e=>{
  if(e.type==='ready'){commandReady(Number(e.text));return;}
  if(e.type==='listening'||e.type==='off'||e.type==='restarting'){
    if(e.type!=='listening')closeCommand();
    showVoice(!voiceOn?'off':e.type==='restarting'?'starting':e.type);bridgeComms();return;
  }
  if(e.type==='error'){say(String(e.text));return;}
  if(standby||document.hidden||!voiceOn||commandPending)return;
  if(e.type==='address'){
    const text=String(e.text).trim().toLowerCase(),command=text.replace(NAME,'');
    const called=NAME.test(text)||performance.now()<calledUntil;
    if(!text||text.length>160)return;
    // Unconstrained speech has access only to destination search.
    const query=/^(?:find|navigate to) (.+)$/.exec(command);
    if(called&&query){closeCommand();atlas?.maps(query[1]);return}
    regional?.dialog(command,called,true);return;
  }
  const text=String(e.text),named=NAME.test(text),command=text.replace(NAME,'');
  // Native per-word scoring is confined to this one read-only query.
  if(e.type==='scene'){
    if(command!=='what do you see'||!(Number(e.sure)>=.5))return;
  }else if(e.type!=='heard'||!(Number(e.sure)>=VOICE_SURE))return;
  if(named&&!command){companion.call();openCommand(true);return;}
  if(regional?.dialog(command,named||performance.now()<calledUntil)){closeCommand();return}
  if(atlas?.answer(command)){calledUntil=0;bridgeComms();return;}
  if(!named&&performance.now()>calledUntil&&!game?.quick(command))return;   // not addressed to the droid
  if(outage)armStandby();
  react(command.includes("left")?-1:1);calledUntil=0;onPhrase(command);
};
// Acknowledge Classic only when the processed reply produces samples.
// Native speech keeps the microphone paused through synthesis and startup.
let classicSource=null,classicGeneration=0;
function cancelClassic(){
  classicGeneration++;
  if(classicSource){classicSource.stop();classicSource=null;speakingUntil=alertUntil;}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelClassic();});
async function decodeClassic(b64,id){
  if(audio.state!=='running')await audio.resume();
  let data;
  if(b64===null){
    if(!/^reply[0-9]+$/.test(id))throw Error('Invalid reply');
    const wav=await fetch('/local-reply/'+id,{cache:'no-store',signal:AbortSignal.timeout(2500)});
    if(!wav.ok)throw Error('Reply unavailable');
    data=await wav.arrayBuffer();
  }else{
    const raw=atob(b64),pcm=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)pcm[i]=raw.charCodeAt(i);
    data=pcm.buffer;
  }
  return audio.decodeAudioData(data);
}
window.rd01VoiceAudio=async (b64,id)=>{
  cancelClassic();
  const generation=classicGeneration;
  const report=result=>voice?.classicResult?.(id,result);
  const cancelled=()=>!soundOn||document.hidden||generation!==classicGeneration;
  if(cancelled())return report('cancelled');
  let deadline;
  try{
    unlock();
    if(!audio)return report('unavailable');
    const buffer=await Promise.race([decodeClassic(b64,id),new Promise((_,reject)=>{
      deadline=setTimeout(()=>reject(Error('Reply startup timeout')),3200);
    })]);
    clearTimeout(deadline);
    if(cancelled())return report('cancelled');
    if(audio.state!=='running')return report('unavailable');
    const t=Math.max(audio.currentTime+.05,audio.currentTime+(speakingUntil-performance.now())/1000+.05),end=t+buffer.duration;
    const src=audio.createBufferSource();src.buffer=buffer;
    const carrier=audio.createOscillator();carrier.frequency.value=48;
    const ring=audio.createGain();ring.gain.value=0;carrier.connect(ring.gain);
    const dry=audio.createGain();dry.gain.value=.45;
    const echo=audio.createDelay(.05);echo.delayTime.value=.011;const back=audio.createGain();back.gain.value=.38;echo.connect(back).connect(echo);
    const low=audio.createBiquadFilter();low.type='highpass';low.frequency.value=320;
    const high=audio.createBiquadFilter();high.type='lowpass';high.frequency.value=3400;
    const out=audio.createGain();out.gain.value=1.6;
    // Measure the reply separately so an unrelated chirp cannot acknowledge it.
    const meter=audio.createAnalyser();meter.fftSize=2048;
    src.connect(ring);src.connect(dry);ring.connect(low);dry.connect(low);low.connect(echo);low.connect(high);echo.connect(high);high.connect(out).connect(meter).connect(analyser);
    const nodes=[src,carrier,ring,dry,echo,back,low,high,out,meter];
    const release=()=>{
      if(classicSource===src){classicSource=null;speakingUntil=alertUntil;}
      for(const node of nodes)node.disconnect();
    };
    const active=await new Promise(resolve=>{
      const onset=new Uint8Array(meter.fftSize);
      const limit=performance.now()+(t-audio.currentTime)*1000+1500;
      let timer;
      const check=()=>{
        if(cancelled())return resolve('cancelled');
        meter.getByteTimeDomainData(onset);
        if(onset.some(v=>Math.abs(v-128)>1))return resolve('playing');
        if(performance.now()>=limit)return resolve('unavailable');
        timer=setTimeout(check,35);
      };
      src.onended=()=>{
        clearTimeout(timer);
        resolve(cancelled()?'cancelled':'unavailable');
        release();
      };
      carrier.start(t);src.start(t);carrier.stop(end+.1);
      classicSource=src;
      timer=setTimeout(check,Math.max(0,(t-audio.currentTime)*1000)+30);
    });
    if(cancelled())return report('cancelled');
    if(active!=='playing'){
      src.stop();carrier.stop();release();
      return report('unavailable');
    }
    const ms=Math.max(0,(end-audio.currentTime)*1000);
    speakingUntil=Math.max(speakingUntil,performance.now()+ms);
    voice?.hold(Math.ceil(ms)+180);
    report('playing');
  }catch{report(cancelled()?'cancelled':'unavailable');}
  finally{clearTimeout(deadline);}
};

function list(node,obs,limit){
  const items=obs.slice(0,limit).map(o=>{const li=document.createElement('li'),b=document.createElement('b'),s=document.createElement('span');
    if(WARM.has(o.name))li.className='warm';b.textContent=cap(o.name);s.textContent=(o.bearing_deg==null?'direction unknown':bearing(o.bearing_deg))+' · '+ago(o.age_ms);li.append(b,s);return li;});
  if(!items.length){const li=document.createElement('li');li.className='none';li.textContent=report?.status.camera.status==='observing'?'Nothing detected in this view':'No fresh camera observations';items.push(li);}
  setRows(node,items);
}
function motorPanel(r,c){
  const enabled=monitor&&r?.head_position?.commissioning===true;
  hide($('motion-controls'),enabled);
  hide($('motor-panel'),!enabled);
  if(!enabled)return;
  const h=r.head_position,m=r.motor;
  const available=m&&c&&(!m.boot||m.boot===c.boot);
  const valid=available&&m.ok;
  cell('m-label',!available?'AWAITING DRIVER':!valid?'NO VALID READ':m.live===false?'LAST DRIVER READ':'LIVE DRIVER READ');
  if(available&&m.live&&m.limit_deg_s&&c.state==='PANNING'){
    cell('m-label',Math.abs(m.step_deg_s).toFixed(1)+'°/s · LIMIT '+m.limit_deg_s+'°/s');
  }
  cell('m-run',available&&Number.isFinite(m.run_ma)?m.run_ma+' mA':'—');
  cell('m-hold',available&&Number.isFinite(m.hold_ma)?m.hold_ma+' mA':'—');
  cell('m-steps',c&&h.fresh?h.step_count??'—':'—');
  cell('m-passes',c&&h.fresh?h.hall_passes??'—':'—');
  cell('m-load',valid&&Number.isInteger(m.sg)?m.sg+(m.live&&m.sg_floor?' · stop ≤ '+m.sg_floor:' · raw, low speed'):'No load sample');
  const hot=available&&(m.overtemp||m.otpw||m.warnings>0);
  cell('m-warn',!available?'—':m.overtemp?'Overtemperature':m.otpw?'High temperature':
    !valid?'Unavailable':m.warnings?m.warnings+' prior warning(s)':'No warnings',hot?'bad':'');
}
// Disconnected standby only affects background work. Never change display settings,
// stored audio choices, Wi-Fi selection, or controller permissions here.
// Sentry with nobody at the tablet: only the guard picture and a slow status check stay on.
// The video, boxes, microphone, GPS and most of the backlight come back at a touch.
function economise(){
  const want=!!guard?.shown&&!companion.owned(),dim=want&&!guard.alert||standby&&wasSentry;
  if(dim!==dimmed){dimmed=dim;try{window.RD01Documents?.lowPower?.(dim);}catch{}}
  if(want===economy)return;
  economy=want;
  if(want){
    for(const timer of activeTimers)clearInterval(timer);
    activeTimers=[];leaveSurface();
    if(voice&&voiceOn){voice.listen(false);showVoice('off');}
    return;
  }
  if(standby)return;
  if(voice&&voiceOn){voice.listen(true);showVoice('starting');}
  // The last slow check may be two seconds old. That is not a lost link.
  if(view.online)lastSuccess=performance.now();
  startWork();if(!polling)schedulePoll(0);
}
// What Sentry noticed, kept on this tablet with its own clock. The droid's clock can be days off.
const watchLog=new WatchLog({load:()=>localStorage.getItem('rd01-sentry-log'),save:t=>localStorage.setItem('rd01-sentry-log',t)});
let logShown='';
function noteWatch(r){
  if(demo||simulation)return;
  const ended=watchLog.update(r),lines=watchLog.lines(6),key=lines.join('|');
  if(key!==logShown){
    logShown=key;
    for(const id of ['guard-log','sentry-log'])$(id).replaceChildren(...lines.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
    $('sentry-history').hidden=!lines.length;
  }
  if(ended)say(ended);
}
function armStandby(){
  clearTimeout(idleTimer);
  idleTimer=setTimeout(enterStandby,STANDBY_MS);
}
function enterStandby(){
  if(view.online||standby||!outage)return;
  // A local game can be played without a droid connection.
  if(game?.active()&&!document.hidden){armStandby();return;}
  $('standby-view').hidden=false;
  standby=true;closeCommand();
  for(const timer of activeTimers)clearInterval(timer);
  activeTimers=[];
  if(voice&&voiceOn){voice.listen(false);showVoice('off');}
  bridgeText('connection','STANDBY');bridgeComms();
  bridgeText('status-word','STANDBY');
  bridgeText('status-text','No droid link · Tap to wake · Retrying automatically');
  if(!polling)schedulePoll(PROBE_MS);
  economise();
}
function resumeWork(){
  if(!standby)return;
  $('standby-view').hidden=true;
  standby=false;economise();
  if(voice&&voiceOn){voice.listen(true);showVoice('starting');}
  startWork();
}
function wakeByTouch(){
  if(!outage)return;
  armStandby();
  if(!standby)return;
  resumeWork();
  bridgeText('status-word','WARNING');
  bridgeText('status-text','Droid link lost');
  updateLinkAge();
  poll();
}
function activity(e){
  // A tap on MIC PAUSED restores the previous choice, without toggling it off.
  if(!$('talk').contains(e.target))wakeByTouch();
}
addEventListener('pointerdown',activity,true);
addEventListener('keydown',activity,true);
// A lease is only a hint to retry the normal authenticated station read.
// Do not lose it to a request still timing out on yesterday's connection.
let retryOnCompletion=false;
function retryStation(){
  if(view.online||document.hidden)return;
  if(polling)retryOnCompletion=true;
  else poll();
}
addEventListener('online',retryStation);
function updateLinkAge(){
  const since=Math.round((performance.now()-lastSuccess)/1000);
  const text=Number.isFinite(since)?`LINK UNAVAILABLE · ${since} s`:'NO LINK';
  if($('connection').textContent!==text)bridgeText('connection',text);
}
function offline(){
  bench?.offline();bootChecks?.offline();circuit?.update(null);guard?.update(null);economise();
  vehicleUI?.offline();
  scene.reset();
  paintPanels=null;companion.update(null);
  // Clear stale state immediately and once per outage, not on every failed probe.
  if(outage){if(!standby)updateLinkAge();return;}
  outage=true;armStandby();
  atlas?.update(null,[],0,true);
  if(view.online)log.add(report?.simulation?'Simulator disconnected':'Droid link lost');
  tracks.clear();roadWatch.reset();personAlert.reset();showPerson();previousHealth='';watchText='';wake=null;lastReply='';
  mode='under_way';modeSeen=false;modeSource='default';
  $('mode').disabled=true;bridgeText('mode','MODE UNKNOWN');$('mode').className='mode';
  bridgeText('watch-cue','No live vehicle data');$('sim-watch').hidden=true;showWatch(null);
  bridgeText('pair-note','Waiting for the droid.');
  $('pair-form').hidden=true;$('pair-toggle').hidden=false;
  $('pair-toggle').textContent='PAIR TABLET';
  $('sim-tag').hidden=true;
  temps.length=0;$('spark-line').removeAttribute('points');
  if(Number.isFinite(lastSuccess)){infoReady=false;infoRetryAt=0;streamEnabled=false;}
  motorPanel(null,null);
  trial?.abort();stats=new LinkStats(performance.now());pictureSequence=null;
  snapshotGeneration++;leaveSurface();stream?.abort();abandon();report=null;
  if(view.online)say(monitor?'':'Connection lost · Movement unconfirmed');
  readySince=null;showAround=false;renderEvents();
  monitor=true;document.body.classList.add('monitor');positionCamera();controls(null);
  lastOperationKey=null;
  document.body.classList.add('offline');view.online=false;view.yaw=view.shown=null;clearSnapshot();
  bridgeText('control-reason','Waiting for the droid');
  bridgeText('dial-hint','No heading available');
  bridgeText('lamp-note','No report');document.querySelector('.lamp').classList.remove('lit');
  for(const id of ['lamp-on','lamp-off'])$(id).classList.remove('sel');
  if(!Number.isFinite(lastSuccess))for(const id of ['msg-head','msg-vision'])
    $(id).textContent='RD01: Cockpit ready. Waiting for the droid.';
  const since=Number.isFinite(lastSuccess)?Math.round((performance.now()-lastSuccess)/1000):null;
  updateLinkAge();$('connection').className='bad';
  resetDeck();
  for(const d of droids)d.setAttribute('class','droid offline');
  if(Number.isFinite(lastSuccess))speak('alert','My connection was interrupted.');
  bridgeWarning='';bridgeUpdate='I’ll reconnect when RD01 is back online.';
  replyUntil=0;closeCommand();bridgeComms();
  bridgeText('aux-title','TEMP');bridgeText('b-state','NO DATA');bridgeText('b-head','—');bridgeText('b-target','—');
  $('marks').replaceChildren();hide($('around-big'),false);$('around-note').textContent=since===null?'No report received yet':`Last update ${since} s ago`;
  $('v-list').replaceChildren();$('boxes').replaceChildren();bridgeText('v-view','HEAD UNKNOWN');bridgeText('v-head','HEAD —');bridgeText('v-age','no frame');bridgeText('frame-note','No link');hide($('frame-note'),false);
  $('reconnect-bridge').hidden=false;door=null;$('door').disabled=true;$('door').hidden=true;
  bridgeText('h-est','HEAD UNKNOWN');bridgeText('h-target','TARGET —');bridgeText('h-state','NO DATA');$('h-state').className='pill none';$('hl-state').textContent='NO DATA';$('hl-state').className='pill none';
  hide($('estimated-pointer'),true);$('h-est').classList.remove('provisional');
  hide($('lock'),true);hide($('target'),true);
  for(const id of ['h-magnet','h-faults','t-temp','hh-temp','t-uptime','t-boot','hl-encl','t-hall','t-reference','t-lamp','hl-faults','l-rtt','t-age','l-crtt'])cell(id,'—');
  $('stream-data').textContent='No link';$('stream-detail').textContent='';$('avc-start').disabled=true;
  $('hl-age').textContent='no report';$('hh-note').textContent='Not reported';
  for(const f of FAULTS)$('fault-'+f).classList.remove('on');
  $('alerts').replaceChildren();showCar(null);
  $('w-tablet').classList.add('down');$('w-ctrl').classList.add('down');$('l-tablet').textContent='no reply';$('l-ctrl').textContent='unknown';$('l-summary').textContent='Tablet ↔ droid · not connected';
  $('statusbar').className='warn';
  bridgeText('status-word',since===null?'OFFLINE':'WARNING');
  bridgeText('status-text',since===null?'Waiting for RD01 · Settings and local tools available':'Droid link lost');
  if(!haltUnacked)bridgeText('status-right','');
}
function renderEvents(events=[]){
  $('event-title').textContent=report?'RECENT EVENTS':'TABLET HISTORY';
  const rows=report?[...events.slice(-3),...log.rows.slice(-1)]:log.rows.slice(-4);
  setRows($('events'),rows.reverse().map(e=>{
    const li=document.createElement('li'),b=document.createElement('b');
    b.textContent=new Date(e.wall_ms).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    li.append(b,e.text);return li;
  }));
}
function show(r,rtt){
  const reconnecting=outage;
  outage=false;clearTimeout(idleTimer);resumeWork();
  alignEventTimes(r,Date.now()-Math.round(rtt/2));
  report=r;const s=r.status,c=s.controller;
  // A non-read-only endpoint is insufficient to enable physical controls.
  monitor=!(infoReady&&simulation&&r.simulation===true&&s.read_only===false&&!demo);
  if(monitor&&(lease||pendingEnable))abandon();
  $('mode').disabled=modeBusy;
  if(reconnecting)log.add(r.simulation?'Simulator connected':'Droid connected');
  const health=c?[c.boot,c.state==='HARD_FAULT',...c.faults].join('/'):'missing';
  if(health!==previousHealth){
    if(!c)log.add('Controller unavailable');
    else if(c.faults.length)log.add('Controller fault · '+c.faults.join(', '));
    else if(previousHealth)log.add('Controller reporting');
    previousHealth=health;
  }
  const inactive=r.companion?.available&&!r.companion.active;
  if(!r.companion?.active)$('sim-tag').hidden=false;
  bridgeText('sim-tag',inactive?'MOTION OFF':r.simulation?'SIMULATED':demo?'DEMO DATA':'MONITOR');
  $('sim-tag').classList.toggle('monitor',monitor&&!r.simulation&&!demo);
  if(reconnecting||document.body.classList.contains('monitor')!==monitor){
    document.body.classList.toggle('monitor',monitor);
    positionCamera();
  }
  showMode(r.mode,r.companion);
  companion.update(r,s.alerts.some(a=>a.severity==='critical')||!!c?.faults.length,rtt);
  if(lease&&!s.control?.session_active&&s.generated_mono_ms>leaseCreated){lease=null;sweep=null;}
  runSweep(s.control);controls(s.control);
  const op=s.control?.lamp_operation&&(!s.control.operation||s.control.lamp_operation.created_mono_ms>=s.control.operation.created_mono_ms)?s.control.lamp_operation:s.control?.operation;
  if(op){const key=`${op.request_id}:${op.status}:${op.updated_mono_ms}`;
    if(key!==lastOperationKey){say(`Last request: ${op.action}${op.action==='YAW'?' '+bearing(op.argument_mdeg/1000):''} · ${op.status} · ${op.detail}`);lastOperationKey=key;}}
  if(!view.online)document.body.classList.remove('offline');
  view.online=true;ackTag();hide($('reconnect-bridge'),true);hide($('door'),monitor);
  // Coalesce ordinary link jitter with the once-a-second deck gauges.
  // Reconnection, missing controller and slow reports remain immediate.
  const linkAge=Math.max(rtt,c?.age_ms??0),displayNow=performance.now();
  if(reconnecting||!c||linkAge>=500||$('connection').className==='bad'||displayNow-linkDisplayAt>=1000){
    linkDisplayAt=displayNow;
    cell('connection',`LINK · ${(linkAge/1000).toFixed(1)} s`,c?'':'bad');
  }
  const [tone,line]=c?STATES[c.state]??['none','']:['none','I cannot hear my head controller.'];
  const known=Number.isFinite(c?.yaw_deg)&&c.reference_valid===true&&c.sensors_valid!==false&&!c.faults.length,stateText=c?c.state.replaceAll('_',' '):'NO CONTROLLER';
  // The amber pointer is display-only.
  // The command dial, voice, game and camera bearings require the reference.
  const remembered=monitor&&c&&!c.faults.length&&r.head_position?.fresh&&!r.head_position.storage_error&&r.head_position.basis==='vehicle'
    ?r.head_position.yaw_deg:null;
  const estimate=known?c.yaw_deg:remembered;
  const estimateText=Number.isFinite(estimate)?bearing(estimate):'—';
  const provisional=!known&&Number.isFinite(estimate)&&r.head_position?.commissioning;
  // Before commissioning the Pico can boot with no driver status. Preserve
  // the input warning and all fault handling. Only clarify this idle case.
  const savedStart=provisional&&c.state==='UNCOMMISSIONED'&&r.head_position.step_count===0&&
    r.head_position.hall_passes===0&&['reference','hall'].includes(r.head_position.anchor);
  // Keep the reference warning current even before the pilot opens Head.
  if(provisional)bridgeText('h-target',savedStart?'SAVED · UNVERIFIED':'UNVERIFIED');
  const awaitingDriver=monitor&&c?.state==='UNCOMMISSIONED'&&c.hall_ready&&!c.sensors_valid&&
    !c.faults.length&&r.head_position?.step_count===0&&r.head_position.fresh&&
    (!r.motor||(r.motor.boot===c.boot&&r.motor.live===false&&r.motor.raw===0&&!r.motor.ok&&
      !r.motor.communication_fault&&!r.motor.warnings&&!r.motor.overtemp&&!r.motor.otpw));
  const driverFault=monitor&&c?.state==='HARD_FAULT'&&c.faults.length===1&&c.faults[0]==='driver';
  const motorIssue=driverFault&&r.companion?.issue?.toLowerCase().includes('driver')?r.companion.issue:null;
  const alertText=a=>motorIssue&&a.id==='controller-fault'?motorIssue:awaitingDriver&&a.id==='sensors-unavailable'
    ?'Driver status missing · Inputs unverified':a.text;
  const viewTag=known?'VIEWING '+facing(c.yaw_deg):c?'HEADING UNVERIFIED':null;
  view.yaw=known?c.yaw_deg:null;
  const droidStyle='droid'+(tone==='move'?' moving':'')+(tone==='bad'?' fault':'')+(c?.lamp_enabled?' lamp-on':'')+(c?'':' offline');
  for(const d of droids)if(d.getAttribute('class')!==droidStyle)d.setAttribute('class',droidStyle);
  const yawOp=s.control?.operation,target=r.companion?.target_deg??(yawOp&&['awaiting-ack','accepted'].includes(yawOp.status)?(yawOp.action==='YAW'?yawOp.argument_mdeg/1000:['CENTRE','RECOVER_CENTRE'].includes(yawOp.action)?0:null):null);
  const at=r.vision_v1?.published_mono_ms??(Number.isFinite(r.camera.frame_age_ms)?
    r.generated_mono_ms-r.camera.frame_age_ms:null);
  const obs=tracks.update(known?r.observations:r.observations.map(o=>({...o,bearing_deg:null})),at,view.yaw);
  r.observations=obs;
  const fullScene=scene.update(r,obs,observations);
  if(!demo&&!simulation&&r.simulation===false)discoveries.add(fullScene);
  const pictureItems=page==='vision'?filterScene(fullScene,visionMode):obs;
  const first=obs.find(o=>WARM.has(o.name))??obs[0];
  // droid line
  let text=provisional&&c.state==='UNCOMMISSIONED'?'Heading unverified. Head shows a step estimate.':line;
  if(motorIssue)text=motorIssue;
  else if(monitor&&c?.state==='HARD_FAULT'&&c.faults.includes('sensor-wiring'))text='Sensor fault. Head position unknown.';
  else if(r.companion?.standalone&&r.companion.mode==='desk'&&!r.companion.active&&!r.companion.issue&&c){
    text=r.companion.state==='asleep'?'Resting. Say “Droid” to wake me.':
      r.companion.blocked||(!r.companion.available?'Desk mode. Camera only.':
      r.companion.state==='attentive'?'I see you.':'Desk mode. Camera live.');
  }
  else if(c?.state==='PANNING'&&target!==null)text=`Turning ${sector(target)==='ahead'?'to the front':sector(target)==='behind us'?'to the rear':sector(target).replace('to the','to your')}.`;
  else if(c?.state==='READY'&&first)text=first.bearing_deg==null?`${cap(first.name)} in view.`:`${cap(first.name)} ${sector(first.bearing_deg)}.`;
  else if(c?.state==='READY'&&!known)text='Heading unverified.';
  else if(c?.state==='READY'&&s.camera.status!=='observing')text='Camera observations unavailable.';
  else if(c?.state==='READY')text=`Nothing in view. Watching ${sector(c.yaw_deg)==='ahead'?'the front':sector(c.yaw_deg)==='behind us'?'the rear':sector(c.yaw_deg).replace('to the','the')+' side'}.`;
  // Host advisories (temperature gate, reference check due, missing inputs) come before small talk.
  const advisory=tone==='bad'?null:s.alerts.find(a=>a.severity==='critical')??s.alerts.find(a=>a.severity==='warning');
  if(advisory)text=alertText(advisory)+'.';
  const doorLine=tone==='bad'?(door=null):runDoor(s.control,c,obs);
  if(game?.active()&&(tone==='bad'||advisory?.severity==='critical'||r.sentry))game.pause('Real alert. Game stopped.');
  $('door').classList.toggle('on',Boolean(door));$('door').toggleAttribute('disabled',posting||(!companion.owned()&&(!lease||!s.control?.actions?.yaw)));
  bridgeText('door-sub',companion.owned()?'Look behind my door':door?(door.phase==='watching'?'Watching · tap to end':'Looking…'):lease?'Look behind my door':autoOff?'Droid is off':'Not ready yet');
  showWatch(r.sleep_watch);
  // Optional trip processing must never cause the camera to disconnect.
  try{atlas?.update(r,obs,rtt,Boolean(tone==='bad'||advisory||c?.faults.length||r.sentry||r.mode.alert));}
  catch{say('Trip data unavailable');}
  if(lease&&r.auto!==undefined&&r.auto===autoOff&&!demo)tellAuto();              // keep the droid's switch in step with this tablet
  // Sentry while this tablet holds the controls: look at what the car reports open, else look around once.
  if(r.sentry&&lease&&!posting&&s.control?.actions?.yaw){
    const key=r.sentry.id+':'+r.sentry.bearing_deg;
    if(key!==sentryKey){sentryKey=key;
      if(r.sentry.bearing_deg!==null){sweep=null;command('YAW',r.sentry.bearing_deg*1000);}
      else if(!sweep){sweep={stops:[90,180,270,0],index:0,waitUntil:0,sent:false};}}
  }
  try{
    vehicleUI.update(r,atlas?.vehicleContext?.(),rtt,Boolean(advisory||sweep||door||r.sentry||r.mode.alert||haltUnacked||autoOff));
  }catch{vehicleUI.offline();}
  updateWatch(r,c,obs,advisory||tone==='bad'||doorLine,rtt);
  const videoAge=hasPicture?performance.now()-pictureAt:Infinity;
  bootChecks?.update(r,rtt,videoAge);circuit?.update(r,rtt);wasSentry=r.companion?.mode==='sentry';noteWatch(r);guard?.update(r);economise();
  bench?.update(r,rtt,videoAge,obs);
  const fromCar=tone==='bad'||advisory?null:carLine();
  if(doorLine){speak(doorLine[0],doorLine[1]);text=doorLine[1];}
  else if(fromCar){speak(fromCar[0],fromCar[1]);text=fromCar[1];}
  else speak(tone==='bad'||advisory?.severity==='critical'?'alert':tone==='hold'||advisory||(c?.state==='READY'&&first&&WARM.has(first.name))?'notice':c?.state==='READY'&&!first?'ok':'info',text);
  // bridge
  bridgeWarning=tone==='bad'||advisory||c?.faults.length||motorIssue||!c?text:'';
  // The body of the reply belongs to RD01. Avoid repeating a setup tip
  // on every ordinary Desk report when the pilot already sees Motion Off.
  const desk=r.companion?.mode==='desk'&&r.companion.standalone&&
    !r.companion.active&&!r.companion.issue&&!fromCar&&!doorLine&&c?.state==='HALTED';
  bridgeUpdate=desk&&r.companion.state==='attentive'?'I see you.':desk&&r.companion.state==='quiet'?'Standing by.':text;
  bridgeComms();
  // The assistant only changes the tablet presentation. Never replace a route,
  // a pilot reply, a controller warning or the camera during a maneuver.
  vehicleUI.present({bridge:page==='bridge',busy:Boolean(standby||document.hidden||bridgeWarning||
    commandPending||performance.now()<calledUntil||performance.now()<replyUntil||atlas?.prompt()||
    regional?.summary()||sweep||door||r.sentry||r.mode.alert||game?.active()),
    eligible:!r.simulation&&r.mode.value==='parked'&&(atlas.eligible()||r.mode.source==='pilot'),
    interrupt:Boolean(bridgeWarning||r.sentry||r.mode.alert||standby||regional?.summary())});
  const tracking=r.companion?.active&&r.companion.mode==='desk'&&c?.state==='READY'?r.companion.tracking:null;
  const activity=tracking?.state==='searching'?'SEARCHING':tracking?.people>1?'CENTERING':tracking?.people?'FOLLOWING':null;
  bridgeText('b-state',c?.state==='UNCOMMISSIONED'?'SETUP DUE':activity||stateText);
  bridgeText('b-head',known?estimateText:c?'UNVERIFIED':'—');
  // With no target the deck shows the link time in this cell. Write the cell once a report:
  // TEMP and then LINK is two changes, and each change repaints a software-drawn screen.
  const linkCell=target===null&&Boolean(c)&&Number.isFinite(rtt);
  if(!linkCell){
    bridgeText('aux-title',target!==null?'TARGET':c?.onchip_temperature?'PICO':'TEMP');
    bridgeText('b-target',target!==null?bearing(target):c?.temperature_valid?c.temperature_c.toFixed(0)+' °C':'—');
  }
  for(const id of ['b-head','b-state','b-target'])$(id).classList.toggle('wide',$(id).textContent.length>10);
  updateDeck(r,known?bearing(view.yaw):null,rtt,linkCell);
  // Retain just the latest report. Switching tabs paints it immediately without
  // repeating a command, advancing a trip or refreshing a supervision timestamp.
  pictureStatus();
  paintPanels=()=>{
  const seeing=s.camera.status==='observing',slow=(page==='health'||page==='link')&&slowDue();
  // Compare this report with the most recent Android post, independent of
  // the slower video diagnostics timer. Never use this for motor targeting.
  nativeBoxes();
  if(!boxesNative&&surfaceSince!==null&&documents?.latestVideoSent){
    try{sentAt=documents.latestVideoSent()}catch{sentAt=-1}
  }
  syncLabels();
  const lit=Boolean(c?.lamp_enabled);
  if(page==='vehicle'&&!$('v-hardware').hidden)showCar(r.car);
  if(page==='bridge'&&showAround){
  const half=r.camera.fov_deg/2*Math.PI/180;
  $('cone').setAttribute('d',`M0 0L${(-Math.sin(half)*190).toFixed(1)} ${(-Math.cos(half)*190).toFixed(1)}A190 190 0 0 1 ${(Math.sin(half)*190).toFixed(1)} ${(-Math.cos(half)*190).toFixed(1)}Z`);
  const marks=obs.filter(o=>o.bearing_deg!=null).slice(0,4).map(o=>{const a=o.bearing_deg*Math.PI/180,g=el('g',WARM.has(o.name)?{class:'warm'}:{});
    g.append(el('circle',{cx:(Math.sin(a)*196).toFixed(1),cy:(-Math.cos(a)*196).toFixed(1),r:9}),el('text',{x:(Math.sin(a)*150).toFixed(1),y:(-Math.cos(a)*150+7).toFixed(1)},cap(o.name)));return g;});
  setRows($('marks'),marks);
  hide($('around-big'),seeing);
  $('around-note').textContent=!showAround?'Tap the picture to expand in Vision':!seeing?'Camera observations unavailable':!known?'Detection bearings require a verified home position':`Direction only · lit sector is the camera view · seen ${ago(r.camera.frame_age_ms)}`;
  }
  if(page==='head'||page==='health'){
  // head
  motorPanel(r,c);
  bridgeText('h-est',Number.isFinite(estimate)?'HEAD EST. '+estimateText:c?'HEAD NOT HOMED':'HEAD UNKNOWN');bridgeText('h-target','TARGET '+(target===null?'—':bearing(target)));
  for(const id of ['h-state','hl-state']){bridgeText(id,stateText);$(id).className='pill '+(tone==='ok'||tone==='move'?'':tone);}
  hide($('estimated-pointer'),!provisional);
  $('h-est').classList.toggle('provisional',Boolean(provisional));
  if(provisional){
    $('estimated-pointer').setAttribute('transform',`rotate(${estimate.toFixed(3)})`);
    bridgeText('h-est',estimateText);
    bridgeText('h-target',savedStart?'SAVED · UNVERIFIED':'UNVERIFIED');
  }
  hide($('lock'),known||provisional||!c);hide($('target'),target===null||!known);if(target!==null)$('target').setAttribute('transform',`rotate(${target})`);
  document.querySelector('.lamp').classList.toggle('lit',lit);$('lamp-on').classList.toggle('sel',lit);$('lamp-off').classList.toggle('sel',!lit);
  bridgeText('lamp-note',!c?'No report':lit?'Commanded ON':monitor||mode==='parked'?'Commanded OFF':'ON is blocked under way');
  const magnet=!c?'—':c.hall_ready?(c.hall_active?'ON MAGNET':'OFF HOME'):'UNAVAILABLE';
  cell('h-magnet',magnet);cell('t-hall',magnet,c&&!c.hall_ready?'warn':'');
  const faults=c?.faults.length?c.faults.join(', ').toUpperCase():c?'NONE':'—';cell('h-faults',faults,c?.faults.length?'bad':'');cell('hl-faults',faults,c?.faults.length?'bad':'');
  }
  if(page==='vision'){
  bridgeText('v-view',viewTag??(c?'HEAD NOT HOMED':'HEAD UNKNOWN'));bridgeText('v-head',known?estimateText:c?'UNVERIFIED':'HEAD UNKNOWN');
  if($('scene-catalogue').hidden)list($('v-list'),pictureItems,20);else catalogue();
  }
  if(!boxesNative&&(page==='vision'||page==='bridge'&&!showAround)&&($('boxes').childElementCount||seeing&&pictureItems.length)){
  const boxes=$('boxes'),count=seeing?pictureItems.length:0;
  while(boxes.childElementCount>count)boxes.lastElementChild.remove();
  for(let i=0;i<count;i++){
    const o=pictureItems[i],b=o.box;
    let d=boxes.children[i];
    if(!d){d=document.createElement('div');d.append(document.createElement('span'));boxes.append(d)}
    d.classList.toggle('warm',WARM.has(o.name));
    const label=o.name.toUpperCase()+(o.hits>=2?' #'+o.id:'');
    if(d.firstChild.textContent!==label)d.firstChild.textContent=label;
    // Apply individual style properties. The packaged page rejects inline style attributes.
    d.style.left=b.x*100+'%';d.style.top=b.y*100+'%';
    d.style.width=b.w*100+'%';d.style.height=b.h*100+'%';
  }
  }
  if(page==='health'&&slow){
  // health
  $('hl-age').textContent=c?'Updated '+ago(c.age_ms):'no controller report';
  if(c){
    const limit=c.onchip_temperature?40:45,hot=!c.temperature_valid||c.temperature_c<0||c.temperature_c>limit;
    cell('t-temp',c.temperature_valid?`${c.temperature_c.toFixed(1)} °C`:'INVALID',hot?'bad':'');
    cell('hl-encl',c.onchip_temperature?'NO SENSOR REPORT':c.temperature_valid?`${c.temperature_c.toFixed(1)} °C`:'INVALID',c.onchip_temperature?'warn':'');
    cell('t-reference',c.reference_valid?(c.reference_warning?'CHECK DUE':'VALID'):'NOT HOMED',c.reference_valid&&!c.reference_warning?'ok':'warn');
    const light=r.companion?.lighting;
    const lamp=lit?'ON':'OFF';
    const detail=light?.profile==='headlights'?'BEAMS':light?.profile?.toUpperCase();
    cell('t-lamp',lamp+(detail?' · '+detail:'')+(lit&&light?.duty_pct?' '+light.duty_pct+'%':''),lit?'warn':'');
    cell('t-uptime',clock(c.uptime_ms));$('t-boot').textContent=`boot ${c.boot.toUpperCase()} · command ${c.last_command_seq??'—'}`;
    cell('t-age',`${Math.round(c.age_ms)} ms`,c.age_ms>350?'warn':'ok');
  }else for(const id of ['t-temp','hl-encl','t-reference','t-lamp','t-uptime','t-boot','t-age'])cell(id,'—');
  const h=r.host;
  cell('hh-temp',h?.cpu_temp_c!=null?`${h.cpu_temp_c.toFixed(0)} °C`:'—');
  const metrics=[];
  if(h?.cores>0&&Number.isFinite(h.load_1m))metrics.push(`Load ${(h.load_1m/h.cores*100).toFixed(0)}%`);
  if(Number.isFinite(h?.memory_used_mb)&&h.memory_total_mb>0)metrics.push(`memory ${h.memory_used_mb} / ${h.memory_total_mb} MB`);
  $('hh-note').textContent=metrics.join(' · ')||(simulation?'Not simulated':'Not reported');
  for(const f of FAULTS)$('fault-'+f).classList.toggle('on',Boolean(c?.faults.includes(f)));
  const alerts=s.alerts.slice(0,3).map(a=>{const li=document.createElement('li');li.className=a.severity;li.textContent=alertText(a);return li;});
  if(!alerts.length){const li=document.createElement('li');li.className='clear';li.textContent='No advisories';alerts.push(li);}
  setRows($('alerts'),alerts);
  renderEvents(r.events);
  }
  if(page==='link'&&slow){
  // link
  $('w-tablet').classList.remove('down');$('w-ctrl').classList.toggle('down',!c);
  $('l-tablet').textContent=`${Math.round(rtt)} ms`;$('l-ctrl').textContent=c?`report ${Math.round(c.age_ms)} ms old`:'no reports';
  cell('l-rtt',`${Math.round(rtt)} ms`);cell('l-crtt',r.controller_link?`${r.controller_link.round_trip_ms} ms`:'—');
  $('l-summary').textContent=c?'Tablet ↔ droid ↔ head controller · connected':'Tablet ↔ droid connected · head controller not reporting';
  }
  };
  paintPanels();
  if(!infoReady&&performance.now()>=infoRetryAt)void loadInfo();
  recordLink(r,rtt);
  if(reconnecting)queueMicrotask(pollSnapshot);
  // status bar
  const worst=s.alerts.find(a=>a.severity==='critical')??s.alerts.find(a=>a.severity==='warning');
  $('statusbar').classList.toggle('warn',!!worst);bridgeText('status-word',worst?'WARNING':'STATUS');bridgeText('status-text',worst?alertText(worst):text);
  if(!haltUnacked){bridgeText('status-right',c?`${c.temperature_valid?c.temperature_c.toFixed(0)+' °C':'TEMP ?'} · FAULTS ${c.faults.length?c.faults.length+' · SEE WHERE ›':'NONE'}`:'');}
}
function sampleTemperature(){const c=report?.status.controller;if(!c?.temperature_valid)return;temps.push(c.temperature_c);if(temps.length>120)temps.shift();
  if(page!=='health')return;
  const lo=Math.min(...temps)-1,hi=Math.max(...temps)+1;$('spark-line').setAttribute('points',temps.map((t,i)=>`${(i/119*300).toFixed(1)},${(56-(t-lo)/(hi-lo)*52).toFixed(1)}`).join(' '));}

function schedulePoll(delay){
  clearTimeout(pollTimer);
  pollTimer=setTimeout(poll,delay);
}
// Session-only receiver opt-in. Never store the header or add it to trip logs.
let useReceiver=false,receiverFix=null,receiverAt=0;
// Optional direct phone connection. Never pass these coordinates to the Pi or the trip recorder.
const phoneLink=window.RD01PhoneGps;
let phoneAt=-Infinity,phoneState=null;
function phonePosition(){
  if(!phoneLink||useReceiver)return null;
  const now=performance.now();
  if(now-phoneAt<120)return phoneState;
  phoneAt=now;
  try{phoneState=JSON.parse(phoneLink.read());}
  catch{phoneState={enabled:true,state:'Unavailable'};}
  return phoneState;
}
function mapPosition(){
  const phone=phonePosition();
  if(phone?.enabled)return phone.fix??null;
  if(!useReceiver)return atlas.locations().fix;
  if(!receiverFix)return null;
  const age=receiverFix.age+performance.now()-receiverAt;
  return age>=0&&age<=8000?{...receiverFix,age}:null;
}
// Optional sensor in the installed app. Old tablets and browsers omit it.
function cabinLightHeader(){
  if(!installed||document.hidden)return {};
  try{
    const lux=window.RD01Documents?.ambientLux?.();
    if(Number.isInteger(lux)&&lux>=0&&lux<=200000)return {'X-RD01-Lux':String(lux)};
  }catch{/* Ambient data is optional. Never interrupt the station poll. */}
  return {};
}
async function poll(){
  if(polling)return;
  clearTimeout(pollTimer);
  polling=true;
  const started=performance.now();
  try{
    const response=await fetch('/api/station',{headers:{...cabinLightHeader(),...(useReceiver?{'X-RD01-Position':'1'}:{}),Authorization:`Bearer ${token}`,...(installed?{'X-RD01-Vision':'boxes-v1'}:{}),...(adaptive&&monitor&&!trial?{'X-RD01-Profile':stats.profile.rate+'/'+stats.profile.quality}:{}),'X-RD01-View':hasPicture?'camera-visible':'camera-waiting'},signal:AbortSignal.timeout(1000),cache:'no-store'});
    if(response.status===401){offline();$('pair-form').hidden=false;$('pair-toggle').hidden=true;bridgeText('pair-note','Pairing token needed.');if(!standby&&page!=='link')go('link');return;}
    if(!response.ok)throw Error('HTTP failure');
    const r=await response.json();
    if(r?.schema===1&&r.status?.camera)r.observations=readVision(r);
    if(r?.schema!==1||r.status?.schema!==2||!r.mode?.value||!r.status.camera||
       !Array.isArray(r.status.alerts)||!Array.isArray(r.observations)||!r.camera||
       !Array.isArray(r.events))throw Error('Invalid report');
    const deployed=response.headers.get('X-RD01-UI');
    if(useReceiver){
      receiverFix=null;
      try{
        const f=JSON.parse(response.headers.get('X-RD01-Fix'));
        if(f&&[f.x,f.y,f.age,f.stamp,f.precision].every(Number.isFinite)&&f.age>=0&&f.precision>0&&f.precision<=40){
          receiverFix=f;receiverAt=started;
        }
      }catch{}
    }
    if(!installed&&deployed&&revision&&deployed!==revision&&monitor&&r.status.read_only&&!document.hidden&&!lease){
      sessionStorage.setItem('rd01-resume',page);
      location.reload();return;
    }
    if($('pair-toggle').hidden||outage){$('pair-form').hidden=true;$('pair-toggle').hidden=false;$('pair-toggle').textContent='CHANGE PAIRING';}
    bridgeText('pair-note','Paired for this session.');
    if((stream||surfaceSince!==null)&&!trial)stats.timing(response.headers.get('X-RD01-Frame'));
    const received=performance.now();
    show(r,received-started);
    lastSuccess=received;
  }catch{if(!monitor||performance.now()-lastSuccess>=(economy?12000:1500))offline();}
  finally{
    polling=false;
    const immediate=retryOnCompletion&&!view.online&&!document.hidden;
    retryOnCompletion=false;
    schedulePoll(immediate?0:standby?PROBE_MS:economy?(guard.alert?700:2000):view.online?250:1000);
  }
}
$('pair-toggle').addEventListener('click',()=>{
  $('pair-form').hidden=!$('pair-form').hidden;
  $('pair-toggle').textContent=$('pair-form').hidden?'CHANGE PAIRING':'CANCEL';
});
$('pair-form').addEventListener('submit',e=>{e.preventDefault();if(!$('token').value.trim())return;$('pair-toggle').hidden=true;$('pair-toggle').textContent='CHANGE PAIRING';token=$('token').value.trim();sessionStorage.setItem('rd01-token',token);$('token').value='';poll();});
for(const id of ['reconnect','reconnect-bridge'])$(id).addEventListener('click',()=>location.reload());
function checkLink(){
  document.documentElement.dataset.rd01Heartbeat=String(performance.now());
  if(performance.now()-lastSuccess>1500)offline();
}

// ---- camera picture (independent of car and head state) -------------------------------------------------
$('labels').addEventListener('change',()=>{
  $('boxes').classList.toggle('nolabels',!$('labels').checked);
  if(boxesNative)nativeBoxes();
});
let pictureAt=-Infinity,pictureSequence=null,stream=null,streamAt=0,retryVideoAt=0;
let fpsAt=0,frames=0,videoFps=0;
let stats=new LinkStats(performance.now()),adaptive=false,dynamic=false,lastRtt=0,trial=null;
const historySamples=[];
const performanceHistory=new RunHistory();
// The 0.20 tablet has one native H.264 surface across the application.
 // Desktop fixtures and legacy web clients retain their own transport.
const documents=window.RD01Documents;
// ---- Pictures and silent video of this screen, saved on the tablet. Installed app only. ----
// The buttons and notes hide before anything is captured. Tapping the clock ends a video.
if(typeof documents?.capture==='function'){
  const note=$('capture-note');
  let job=null,serial=0,timer=null,noteTimer=null;
  const read=()=>{try{return JSON.parse(documents.capture('state'));}catch{return {state:'idle',serial,note:''};}};
  const tell=(text,ms=0)=>{clearTimeout(noteTimer);note.textContent=text;note.hidden=!text;if(text&&ms)noteTimer=setTimeout(()=>{note.hidden=true;},ms);};
  const end=()=>{job=null;clearInterval(timer);timer=null;document.body.classList.remove('capturing');};
  function begin(kind){
    if(job)return;
    const s=read();serial=s.serial;
    // Just after Android's consent dialog its status bar is still showing: wait for it to go.
    job={kind,step:'arm',at:performance.now(),fresh:s.state==='idle'};
    if(s.state==='idle')documents.capture('arm');
    timer=setInterval(tick,200);tick();
  }
  function tick(){
    const s=read(),now=performance.now();
    if(s.serial!==serial){               // a result or a refusal
      serial=s.serial;
      if(s.state!=='recording'){end();tell(s.note,4500);return;}
    }
    if(job.step==='arm'){
      if(s.state==='ready'){job.step='count';job.at=now;}
      else if(now-job.at>60000){end();tell('');}
    }else if(job.step==='count'){
      const left=(job.kind==='record'?3000:600)+(job.fresh?3000:0)-(now-job.at);
      const count=Math.min(3,Math.max(1,Math.ceil(left/1000)));
      if(job.kind==='record')tell('Recording in '+count+' · tap the clock to stop');
      else if(job.fresh)tell('Picture in '+count);
      if(left<=0){tell('');document.body.classList.add('capturing');job.step='go';job.at=now;}
    }else if(job.step==='go'){
      if(now-job.at>=200){documents.capture(job.kind);job.step=job.kind==='record'?'starting':'wait';job.at=now;}
    }else if(job.step==='starting'){
      if(s.state==='recording')job.step='recording';
      else if(now-job.at>6000){end();tell('Video did not start.',4500);}
    }else if(job.step==='recording'){
      if(s.state!=='recording')end();
    }else if(now-job.at>9000){end();tell('No picture was taken.',4500);}
  }
  $('shot').hidden=$('record').hidden=false;
  $('shot').onclick=()=>begin('shot');$('record').onclick=()=>begin('record');
  $('pilot-time').addEventListener('click',()=>{if(job?.step==='recording')documents.capture('stop');});
}
let preferSurface=softwareScreen;
try{
  const saved=documents?.videoPreference?.()||localStorage.getItem('rd01-surface');
  if(saved==='on'||saved==='off')preferSurface=saved==='on';
}catch{}
let surfaceSince=null,previousNative=null,nativeRetry=0,nativeFailures=0,renderMs=null;
let sentAt=null,overlayDelta=null,surfaceBlocked=false,surfaceCodec='';
const canSurface=!!installed&&typeof documents?.bridgeVideo==='function';
const nativeOnly=canSurface&&typeof documents.saveFrame==='function';
if(nativeOnly)preferSurface=true;
// A newer tablet app draws the boxes itself over its own picture, from camera results the droid
// pushes to it. While it says that feed is live the page leaves its own boxes out on Bridge: a
// moved box in the page is a repaint. Asked once a report, so an older app or droid, or a feed
// that stops, puts the page's boxes back at the next report.
let boxesNative=false,boxesRequested=false;
function nativeBoxes(){
  let live=false;
  // The camera game paints its own targets. Miniature previews never take the box layer.
  const full=page==='vision'||page==='bridge'&&!showAround;
  const extended=page==='vision'&&!!report?.vision_v1;
  const supported=!extended||report?.scene_v1&&typeof documents?.sceneBoxes==='function';
  if(full&&supported&&surfaceSince!==null&&typeof documents?.bridgeBoxes==='function'){
    boxesRequested=true;
    try{live=(extended?documents.sceneBoxes($('labels').checked,visionMode):documents.bridgeBoxes($('labels').checked))===true}catch{}
  }else if(boxesRequested){
    boxesRequested=false;
    try{documents.stopBoxes?.()}catch{}
  }
  if(live&&!boxesNative)$('boxes').replaceChildren();
  boxesNative=live;
}
const nativeOption=$('surface-option');
function optionText(){
  nativeOption.hidden=!canSurface||nativeOnly;
  nativeOption.setAttribute('aria-pressed',String(preferSurface));
  nativeOption.textContent='Bridge video · '+(preferSurface?(surfaceBlocked?'Canvas fallback':'Android surface'):'Web canvas');
}
nativeOption.onclick=()=>{
  preferSurface=!preferSurface;surfaceBlocked=false;nativeRetry=nativeFailures=0;
  try{documents?.rememberVideo?.(preferSurface)}catch{}
  try{localStorage.setItem('rd01-surface',preferSurface?'on':'off')}catch{}
  optionText();
};
optionText();
function leaveSurface(){
  if(surfaceSince===null)return;
  surfaceSince=previousNative=renderMs=sentAt=null;surfaceCodec='';
  document.documentElement.classList.remove('native-video','native-game');
  boxesNative=boxesRequested=false;
  try{documents.stopVideo()}catch{}
  try{documents.stopBoxes?.()}catch{}
  stats.reset(performance.now());pictureSequence=null;
  clearSnapshot();
}
function syncLabels(){
  overlayDelta=sentAt===-1?null:overlaySkew(sentAt,report?.vision_v1?.published_mono_ms);
  const tooOld=sentAt===-1||overlayDelta!==null&&(overlayDelta>350||overlayDelta< -100);
  if(!boxesNative)$('boxes').classList.toggle('out-of-sync',tooOld);
}
function nativeSample(x,y,w,h){
  if(sentAt===-1||overlayDelta!==null&&(overlayDelta>350||overlayDelta< -100))return null;
  const pixels=documents.colourSample(x,y,w,h);
  return pixels?JSON.parse(pixels):null;
}
function trySurface(){
  const now=performance.now(),pi=report?.generated_mono_ms;
  if(!canSurface||!preferSurface||surfaceBlocked||now<nativeRetry||(!nativeOnly&&(page!=='bridge'||showAround))||
     !monitor||!streamEnabled||demo||trial||document.hidden||!view.online||standby||guard?.shown||
     !Number.isFinite(pi)||!Number.isFinite(lastSuccess)||now-lastSuccess>1200){
    leaveSurface();return false;
  }
  try{
    if(surfaceSince===null){
      if(!documents.pairedVideo(token)){nativeRetry=now+5000;return false}
      surfaceSince=now;stats.reset(now);fpsAt=now;frames=videoFps=0;
      pictureSequence=null;sentAt=null;
    }
    const traffic=nativeOnly&&page==='game'&&game?.traffic?.()&&visualsAllowed()&&$('game-canvas').clientWidth>0;
    document.documentElement.classList.toggle('native-game',!!traffic);
    let b=$(traffic?'game-canvas':'picture').getBoundingClientRect();
    if(traffic){
      const width=Math.min(b.width,b.height*16/9),height=width*9/16;
      b={x:b.x+(b.width-width)/2,y:b.y+(b.height-height)/2,width,height};
    }
    if(b.width<30||b.height<20){leaveSurface();return false}
    const raw=documents.bridgeVideo(b.x/innerWidth,b.y/innerHeight,b.width/innerWidth,b.height/innerHeight,
      pi+now-lastSuccess+lastRtt/2);
    // The H.264 encoder takes the camera over in a few seconds; the tablet says while it is still starting.
    if(!raw&&(now-surfaceSince<2300||documents.videoStarting?.())){
      // Do not label the old image live while Android replaces the decoder surface.
      if(hasPicture)clearSnapshot();else pictureStatus();
      surfaceCodec='';videoFps=0;
      return true;
    }
    if(!raw||raw==='failed')throw Error('No surface');
    const v=JSON.parse(raw);
    if(!Array.isArray(v)||v.length<12||!v.every(Number.isFinite)||v[1]>1000)throw Error('Stalled surface');
    const [seq,elapsed]=v,render=v[9],session=v[10],sent=v[11];
    const prev=previousNative?.[10]===session?previousNative:null;
    if(!prev){
      surfaceCodec=documents.videoCodec?.()==='avc'?'H.264':'JPEG';
      if(previousNative){stats.reset(now);videoFps=0;}
    }
    previousNative=v;
    const diff=i=>Math.max(0,v[i]-(prev?.[i]??0));
    if(diff(3)){
       stats.received+=diff(2);stats.frames+=diff(3);stats.bytes+=diff(4);
       stats.replaced+=diff(5);stats.stale+=diff(6);
       stats.surfaceBatch(v,diff(3));renderMs=render;
       pictureAt=now-elapsed;pictureSequence=String(seq);sentAt=sent;
       if(!document.documentElement.classList.contains('native-video'))document.documentElement.classList.add('native-video');
       if(!hasPicture){hasPicture=true;pictureStatus()}
       if(now-surfaceSince>10000)nativeFailures=0;
       syncLabels();
       frame();
    }
    return true;
  }catch{
    leaveSurface();stats.restarts++;
    if(nativeOnly){nativeRetry=now+1200;return true;}
    nativeRetry=now+15000;
    if(++nativeFailures>=3)surfaceBlocked=true;
    optionText();return false;
  }
}


function recordLink(r,rtt){
  lastRtt=rtt;
  const c=r.status.controller;
  const sample=stats.sample(performance.now(),{
    enabled:adaptive&&monitor&&!trial&&!document.hidden, dynamic,
    temperature:r.host?.cpu_temp_c,parked:mode==='parked',
    deskIdle:r.companion?.standalone===true&&r.companion.mode==='desk'&&r.companion.active===false,
    thumbnail:page!=='vision'&&page!=='head'&&(page!=='bridge'||showAround),
    moving:['PANNING','CENTERING','REFERENCING','HOMING','BENCH_SCAN'].includes(c?.state),
    reverse:r.car?.gear==='R',speed:r.car?.speed_kph,
    people:r.observations.some(o=>WARM.has(o.name))
  });
  $('avc-start').disabled=!view.online||mode!=='parked'||!hasPicture;
  if(!sample)return;
  const p=stats.profile;
  const native=surfaceSince!==null;
  if(native)videoFps=pictureAt>performance.now()-350?Math.round(sample.postFps??sample.fps):0;
  const codec=native?(surfaceCodec?'Android '+surfaceCodec:'Connecting'):trial?'H.264':stream?'JPEG':'Snapshot';
  const label=trial?'buffer':native||stream?'est. age':'';
  $('stream-data').textContent=codec+' · '+sample.mbps.toFixed(2)+' Mbps'+
    (label?' · '+label+' '+Math.round(sample.age)+' ms':'');
  $('stream-detail').textContent=trial?'Bench trial · '+trial.rate+' Mbps target':
    (native||stream?p.reason+' · '+p.rate+' fps cap · '+Math.round(sample.inputFps)+' in · '+Math.round(sample.fps)+' drawn · '+Math.round(sample.decode)+' ms decode':'Waiting for stream');
  historySamples.push({time:Date.now(),codec,trialMbps:trial?.rate??null,stationRttMs:rtt,piTempC:r.host?.cpu_temp_c,...sample,renderMs,overlayDelta,output:native?'surface posts':'canvas draws',profile:{...p}});
  if(historySamples.length>60)historySamples.shift();
  performanceHistory.record(performance.now(),historySamples.at(-1),()=>documents.performanceSample());
}
function trialControls(on){
  $('avc-start').hidden=on;$('avc-rate').hidden=on;$('avc-end').hidden=!on;
}
$('avc-end').addEventListener('click',()=>trial?.abort());
$('avc-start').addEventListener('click',async()=>{
  if(trial||!monitor||mode!=='parked'||page!=='vision'||!view.online||!hasPicture||!canTrial())return;
  const controller=trial=new AbortController();
  controller.rate=Number($('avc-rate').value);
  const generation=++snapshotGeneration;
  stream?.abort();clearSnapshot();trialControls(true);
  stats=new LinkStats(performance.now());
  let seq=0;
  try{
    await decodeTrial({rate:controller.rate,token,controller,
      bytes:n=>{stats.bytes+=n;},
      frame:(image,bufferMs,skipped)=>{
        if(controller.signal.aborted||generation!==snapshotGeneration)return;
        stats.ages.push(bufferMs);stats.gaps+=skipped;stats.received++;
        present(image,'avc-'+(++seq),generation);
      }});
  }catch{/* Always return to the default stream, including on decoder failure. */}
  finally{
    trial=null;trialControls(false);clearSnapshot();pictureSequence=null;
    stats=new LinkStats(performance.now());retryVideoAt=0;
    $('stream-detail').textContent='Trial ended · restoring JPEG';
    pollSnapshot();
  }
});

function present(image,sequence,generation){
  if(generation!==snapshotGeneration||document.hidden||!view.online)return;
  const canvas=$('snapshot');
  const sourceW=image.videoWidth||image.width,sourceH=image.videoHeight||image.height;
  if(!sourceW||!sourceH)return;
  // Keep the full input on Bridge and Vision. Avoid a 720p backing store
  // for the small picture-in-picture preview on the other pages.
  const width=page==='vision'||page==='game'||page==='bridge'&&!showAround?sourceW:Math.min(448,sourceW);
  const height=Math.round(width*sourceH/sourceW);
  if(canvas.width!==width||canvas.height!==height){
    canvas.width=width;canvas.height=height;
    $('picture').style.setProperty('--ratio',String(sourceW/sourceH));
  }
  canvas.getContext('2d',{alpha:false,willReadFrequently:softwareScreen}).drawImage(image,0,0,width,height);
  pictureAt=performance.now();stats.displayed(pictureAt);pictureSequence=sequence;
  frame();
  if(!hasPicture){fpsAt=pictureAt;frames=0;videoFps=0;hasPicture=true;pictureStatus();}
  else frames++;
  if(pictureAt-fpsAt>=2000){
    videoFps=Math.round(1000*frames/(pictureAt-fpsAt));frames=0;fpsAt=pictureAt;
  }
}
// A single paired connection replaces per-frame Wi-Fi requests. Do not
// play through queued frames after a stall or use a picture from a previous tab session.
async function receiveVideo(){
  const controller=new AbortController(),generation=snapshotGeneration;
  stream=controller;streamAt=performance.now();
  const meter=stats;
  const age=time=>(report?.generated_mono_ms+performance.now()-lastSuccess+lastRtt/2-time)|0;
  const queue=latestJPEG({
    stats:meter,
    decode:item=>createImageBitmap(new Blob([item.jpeg],{type:'image/jpeg'})),
    expired:item=>controller.signal.aborted||generation!==snapshotGeneration||age(item.time)>350,
    display:(image,item)=>{
      sentAt=item.time;syncLabels();
      meter.ages.push(Math.max(0,age(item.time)));
      present(image,item.sequence,generation);
    },
    onError:()=>controller.abort()
  });
  try{
    const r=await fetch('/api/video',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:controller.signal});
    if(!r.ok)throw Error('Video unavailable');
    const reader=r.body.getReader();
    const header=new Uint8Array(12),fields=new DataView(header.buffer);
    let dest=header,offset=0,sequence,time;
    while(!controller.signal.aborted){
      const {value,done}=await reader.read();
      if(done)break;
      let at=0;
      while(at<value.length){
        const n=Math.min(value.length-at,dest.length-offset);
        dest.set(value.subarray(at,at+n),offset);offset+=n;at+=n;
        if(offset!==dest.length)continue;
        offset=0;
        if(dest===header){
          const length=fields.getUint32(0);
          if(length<4||length>4194304)throw Error('Bad video frame');
          sequence=String(fields.getUint32(4));time=fields.getUint32(8);
          dest=new Uint8Array(length);
        }else{
          const jpeg=dest;dest=header;
          meter.packet(jpeg.length+12,Number(sequence));
          if(sequence!==pictureSequence)queue.push({jpeg,sequence,time});
        }
      }
    }
  }catch{/* Snapshot fallback while the continuous stream reconnects. */}
  finally{
    queue.close();controller.abort();stream=null;
    if(generation===snapshotGeneration){meter.restarts++;retryVideoAt=performance.now()+3000;}
    else retryVideoAt=0;
  }
}
// Late pictures are never shown as live, so a weak link looks like no camera.
function waitingText(){
  if(report?.companion?.rest?.camera_off)return 'Low power watch · tap to wake the camera';
  let late=false;
  try{late=!!documents.videoLate?.();}catch{}
  return late?'Weak Wi-Fi · video delayed':pictureSeen?'Video paused · reconnecting…':'Connecting to camera…';
}
function pictureStatus(){
  if(hasPicture)pictureSeen=true;
  hide($('live'),!hasPicture);hide($('frame-note'),hasPicture);
  hide($('boxes'),!hasPicture&&!simulation);
  bridgeText('frame-note',!view.online?'No link':trial?'Starting H.264 trial…':simulation?'Simulation · no camera picture':nativeOnly?waitingText():'Waiting for camera');
  hide($('cam-direction'),!hasPicture);
  hide($('camera-fps'),!hasPicture||!videoFps);
  if(hasPicture&&videoFps)bridgeText('camera-fps',videoFps+' FPS'+(surfaceCodec?' · Android '+surfaceCodec:''));
  bridgeText('v-age',hasPicture?(videoFps?videoFps+' fps'+(nativeOnly?' · H.264':''):'Live'):'No live frame');
  $('save').disabled=!hasPicture||mode!=='parked';
  bridgeText('save',mode!=='parked'?'PARK TO SAVE':hasPicture?'SAVE PICTURE':'NO PICTURE');
}
function clearSnapshot(){
  if(hasPicture){const canvas=$('snapshot');canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);}
  hasPicture=false;sentAt=null;pictureStatus();
}
async function pollSnapshot(){
  // A repeat of the same JPEG sequence cannot extend the LIVE indication.
  if(hasPicture&&performance.now()-pictureAt>=1500)clearSnapshot();
  if(trial)return;
  if(stream){
    if(canSurface&&preferSurface&&page==='bridge'&&!showAround&&!surfaceBlocked&&performance.now()>=nativeRetry&&
       Number.isFinite(report?.generated_mono_ms)&&Number.isFinite(lastSuccess)&&documents.pairedVideo(token)){
      snapshotGeneration++;stream.abort();return;
    }
    if(document.hidden||!view.online||performance.now()-Math.max(pictureAt,streamAt)>1800)stream.abort();
    return;
  }
  if(snapshotBusy||demo||document.hidden||!view.online)return;
  if(trySurface()||nativeOnly)return;
  if(streamEnabled&&performance.now()>retryVideoAt){void receiveVideo();return;}
  snapshotBusy=true;const generation=snapshotGeneration;
  let image;
  try{
    const r=await fetch('/api/snapshot',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(1000)});
    if(!r.ok)return;
    const sequence=r.headers.get('X-RD01-Snapshot-Sequence');
    if(sequence===null||sequence===pictureSequence)return;
    const blob=await r.blob();stats.bytes+=blob.size;
    image=await createImageBitmap(blob);
    sentAt=null;syncLabels();present(image,sequence,generation);
  }catch{/* Transient gaps are bounded by the expiry check above. */}
  finally{image?.close();snapshotBusy=false;}
}
// Keep station, alerts and controller supervision on their original timers.
function videoTick(){
  const idle=surfaceSince!==null&&hasPicture&&page==='bridge'&&!showAround&&
    report?.status?.controller?.state==='HALTED'&&!report?.companion?.active&&
    !report?.observations?.length&&!bridgeWarning&&performance.now()>=Math.max(speakingUntil,calledUntil);
  if(idle&&performance.now()-pictureAt<270)return;
  pollSnapshot();
}
function startWork(){
  if(activeTimers.length)return;
  bridgeClock();
  activeTimers=[setInterval(()=>{if(!document.hidden){bridgeClock();bridgeComms();}},1000),
    setInterval(()=>{if(surfaceSince===null&&(!hasPicture||performance.now()-pictureAt>120))frame()},100),
    setInterval(checkLink,250),setInterval(renewControls,250),
    setInterval(sampleTemperature,1000),setInterval(videoTick,200)];
}
function download(blob,name){
  if(!blob){say('Could not create the file.');return;}
  if(window.RD01Documents){
    const reader=new FileReader();
    reader.onload=()=>window.RD01Documents.save(name,reader.result.split(',')[1]);
    reader.onerror=()=>say('Could not prepare the file.');
    reader.readAsDataURL(blob);return;
  }
  const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
const stamp=()=>new Date().toISOString().replace(/[:.]/g,'-');
$('save').addEventListener('click',()=>{
  if(!hasPicture||mode!=='parked')return;
  if(nativeOnly){documents.saveFrame(`rd01-picture-${stamp()}.png`);return;}
  $('snapshot').toBlob(b=>{download(b,`rd01-picture-${stamp()}.jpg`);},'image/jpeg',.9);
});
$('export').addEventListener('click',()=>{download(new Blob([JSON.stringify({exported:new Date().toISOString(),simulation,online:view.online,tablet:log.rows,events:report?.events??[],sentry:watchLog.rows,status:report?.status??null,stream:historySamples,performanceHistory:performanceHistory.rows},null,1)],{type:'application/json'}),`rd01-log-${stamp()}.json`);});

// A connection can drop between loading the page and discovering live video.
// Retry capability discovery after telemetry recovers, without delaying that recovery.
let infoReady=false,infoRetryAt=0;
async function loadInfo(){
  infoRetryAt=Infinity;
  try{
    const response=await fetch('/api/info',{signal:AbortSignal.timeout(2000),cache:'no-store'});
    if(!response.ok)throw Error('No station information');
    const info=await response.json();
    demo=Boolean(info.demo);simulation=info.simulation===true&&info.read_only===false;

    revision=info.revision??null;
    adaptive=info.adaptive===true;dynamic=info.dynamic_quality===true;
    $('avc-tools').hidden=nativeOnly||!(info.avc_trial&&monitor&&canTrial());
    // Earlier app versions can opt into the parked comparison.
    try{documents?.videoAvc?.(info.avc_units?4:0)}catch{}
    streamEnabled=monitor&&info.read_only===true&&!demo&&!simulation&&
      (nativeOnly?info.avc_continuous===true:info.video==='jpeg-v1');
    $('protocol').textContent=info.protocol??'RV2';

    infoReady=true;
  }catch{infoRetryAt=performance.now()+5000;}
}
const resumePage=sessionStorage.getItem('rd01-resume');sessionStorage.removeItem('rd01-resume');


// ---- the game (game.mjs) ------------------------------------------------------------------
// The droid's game lines are spoken in its own voice; without the tablet app they show as text.
function gameSay(text){
  lastReply=text;say(text);for(const id of ['msg-head','msg-vision'])$(id).textContent='RD01: '+text;
  if(!soundOn)return;unlock();
  if(voice)voice.say(text);else{const ms=chirp('info',text);speakingUntil=Math.max(speakingUntil,performance.now()+ms);}
}
// Park must come from a fresh, trusted vehicle sample.
const visualsAllowed=()=>atlas?.eligible()===true;
game=createGame({
  report:()=>report,say:gameSay,turn,el:$,unlock,holdMic,visuals:visualsAllowed,allowed:visualsAllowed,
  cameraFrame:()=>view.online&&hasPicture&&!document.hidden?{canvas:$('snapshot'),at:pictureAt,sample:nativeOnly?nativeSample:null}:null,
  canFollow:()=>!monitor&&!demo&&view.online&&page==='game'&&!document.hidden&&view.yaw!==null&&mode==='parked'&&
    Boolean(lease&&lastControl?.actions?.yaw)&&performance.now()-lastSuccess<1500,
  canTurn:()=>!$('centre').disabled&&!posting,
  headDeg:()=>view.yaw,
  sound:()=>soundOn&&audio?.state==='running'?{ctx:audio,out:analyser}:null,
  visible:()=>page==='game'&&!document.hidden,
});

regional=navigatorHUD({
  guide:text=>{
    if(!soundOn||standby||document.hidden||report?.status?.controller?.faults?.length||commandPending||game?.active()||
       performance.now()<Math.max(calledUntil,speakingUntil,replyUntil-4500))return false;
    reply(text);return true;
  },
  reply,dictate:on=>voice?.addressMode?.(on),
  exit:()=>go('bridge'),local:()=>atlas.localMaps(),trips:()=>atlas.trips(),
  saved:()=>atlas.locations().places,fix:mapPosition,
  phone:phoneLink?phonePosition:null,
  navigationActive:(on,guiding=false)=>{phoneAt=-Infinity;phoneLink?.navigating?.(on,guiding);},
  choosePhone:()=>{useReceiver=false;receiverFix=null;phoneAt=-Infinity;phoneLink?.choose();},
  receiver:()=>useReceiver,switchReceiver:()=>{
    if(!useReceiver&&phonePosition()?.enabled)phoneLink.off();
    phoneAt=-Infinity;receiverFix=null;useReceiver=!useReceiver;
  },
  location:()=>useReceiver?{enabled:true,hasGps:true}:atlas.locations().location,enableLocation:()=>window.RD01Location?.enable(true),
  savePin:(key,p)=>atlas.saveRegional(key,p),
  mic:notify=>{
    if(!voice||!voiceOn||standby){notify('Microphone off. Enable it on Bridge.');return}
    $('pilot-call').click();
    notify(commandPending?'Opening microphone…':performance.now()<calledUntil?'Listening…':'Starting microphone…');
  },
  sound:()=>soundOn,toggle:()=> $('sound').click()
});
vehicleUI=attachVehicle({
  post:carPost,react,reply,go,hardware:()=>showCar(report?.car),
  trips:key=>atlas.trips(key),gps:()=>atlas?.vehicleContext()?.gpsAge,
  canSpeak:(finishing=false)=>!standby&&!document.hidden&&!bridgeWarning&&!commandPending&&performance.now()>calledUntil&&
    (performance.now()>replyUntil||finishing&&lastReply==='Running the system check.'||finishing&&lastReply.startsWith('Waiting for the droid.')),
  picture:()=>hasPicture&&performance.now()-pictureAt<1500
});
atlas=attachAtlas({
  regional,
  go,reply,camera:()=>{showAround=false;go('bridge');},asleep:()=>standby,canAsk:()=>!!voice&&voiceOn&&soundOn&&voice.state()==='listening'&&performance.now()>speakingUntil,
  silence:()=>voice?.cancelReply?.(),
  play:()=>{unlock();game.phrase('space game');},
  stop:()=>game.stop(),
  frame:()=>view.online&&hasPicture?{at:pictureAt,canvas:$('snapshot'),sample:surfaceSince!==null?nativeSample:null,fps:videoFps}:null,
});
bootChecks=bootPanel(window.RD01Documents);
circuit=circuitPanel(()=>{try{return !!window.RD01Documents?.videoLate?.();}catch{return false;}});
guard=guardView({allowed:()=>!demo&&!simulation&&!standby&&!game?.active()&&!commandPending&&performance.now()>calledUntil,changed:()=>{positionCamera();economise();}});
$('circuit-tab').addEventListener('click',()=>circuit.draw());
// A reported fault opens the picture of where it is.
for(const id of ['statusbar','msg-bridge'])$(id).addEventListener('click',()=>{
  if(outage||!report?.status.controller?.faults.length)return;
  go('health');$('circuit-tab').click();
});
if(installed)window.rd01LocalLink=available=>{
  bootChecks.localLink(available);
  if(available)retryStation();
};
if(installed&&document.documentElement.dataset.localDrive==='yes'){
  bench=drivePanel({companion,visible:()=>page==='bridge'&&!standby&&!outage&&!showAround&&!document.hidden&&!simulation&&!demo,
    react,reply,activeSpeech:()=>soundOn&&voice&&!commandPending&&!bridgeWarning&&performance.now()>calledUntil,
    record:line=>window.RD01Documents?.commissioning?.(line)});
}
void loadInfo();
go(monitor&&Object.hasOwn(NAMES,resumePage)?resumePage:'bridge');offline();startWork();poll();
document.documentElement.dataset.cockpitReady='ready';
if(installed)window.RD01Documents?.cockpitReady?.(launchId);
