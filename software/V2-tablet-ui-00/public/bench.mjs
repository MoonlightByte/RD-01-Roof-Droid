// The only input is the local, packaged trace. No control session, consent,
// identity, driver profile or raw image is saved by this replay.
import {Driver} from './driver.mjs';
import {signed,A,V} from './look-plan.mjs';
import {RoadWatch} from './copilot.mjs';

const valid=Number.isFinite;
const goalFor=(yaw)=>((Math.round(yaw)%360)+360)%360;
const clock=t=>Math.floor(t/60000)+':'+String(Math.floor(t/1000)%60).padStart(2,'0');
const text=(id,value)=>{const e=document.getElementById(id);if(e.textContent!==value)e.textContent=value;};

export class Playback{
  constructor(source,Feed){
    this.source=source;this.Feed=Feed;this.feed=new Feed();this.driver=new Driver();
    this.read=0;this.idx=0;this.goal=0;this.intent=null;this.start=0;this.hold=null;
    this.windows=0;this.targets=0;
  }
  tick(ms,pose,age,frame){
    const {rows}=this.source;
    while(this.idx<rows.length&&rows[this.idx][0]<=ms){
      const [end,at,key,data]=rows[this.idx++];
      if(key==='reset'){this.feed=new this.Feed();continue;}
      this.feed.put(key,data,at,end);
      if(key!=='volts')this.read++;
    }
    const v=this.feed.snapshot(ms);
    const car={...v,link:valid(v.age.gear)?'ok':'connecting',values_assumed:true,age_ms:v.age.gear??null};
    const fresh=k=>valid(v.age[k])&&v.age[k]+age<=1500;
    const cue=!fresh('gear')||v.hazards?null:
       v.gear==='R'&&v.reverse===true&&fresh('reverse')?'rear':
       v.gear==='D'&&v.reverse!==true&&fresh('stalk')&&['left','right'].includes(v.indicator)?v.indicator:null;
    const result=this.driver.observe(car,ms,1760000000000+ms,{pose,frameAge:frame,override:frame>500});
    const prior=this.goal;
    const missing=!fresh('gear')||v.gear==='R'&&!fresh('reverse')||v.gear==='D'&&!fresh('stalk');
    if(this.intent!==cue){
      if(cue){this.windows++;this.start=ms;this.hold=null;}
      else if(missing){
        this.hold=ms;
        if(Math.abs(pose.rate)>.01)this.goal=goalFor(pose.heading+pose.rate*Math.abs(pose.rate)/(2*A));
      }
      this.intent=cue;
    }
    if(!cue&&(!missing||this.hold==null||ms-this.hold>=4000))this.goal=0;
    const request=result.decision?.target;
    if(cue&&ms-this.start>=200&&valid(request)&&Math.abs(request)<=180&&frame<=500)
      this.goal=goalFor(request);
    if(ms>=this.source.last)this.goal=0;
    if(prior!==this.goal)this.targets++;
    return {car,cue,goal:this.goal,changed:prior!==this.goal};
  }
}

// This suite replays the recorded commands, not the uneventful time in
// between. Starts at the trigger, then checks the opposite direction.
// Only available in the explicitly packaged private bench build.
export const turnCases=[
  ['Repeat trigger',17,276],['Mirror',-17,276],['Short left',-17,225],
  ['Rear',180,22759],['Left',-62,269],['Right',17,543],['Right',17,839],
  ['Left',-17,827],['Left',-17,1886],['Right',17,2452],['Right',17,1637],
  ['Right',17,823],['Left',-17,1645],['Original trigger',17,276],['Modeled tail',62,825]
];

export function drivePanel({companion,visible,react,reply,activeSpeech,record}){
  const $=id=>document.getElementById(id);
  const panel=$('bench-line'),open=$('bench-open'),close=$('bench-end');
  const preview=$('bench-preview'),live=$('bench-live');
  const watch=new RoadWatch(),turns=$('bench-segments');
  let segments=false,index=0,phase='wait',timer=null,changedAt=0,since=0,peak=0,quiet=0;
  let state='closed',data,Feed,motor=false,run=null,latest=null,begin,boot,seq=0,issued=0,commandAt=0;
  let lastYaw,lastAt,previous=-1,until=0,mark=-1,spoken=-Infinity,previousCue='';
  const active=()=>state==='running'||state==='homing'||state==='preparing'||state==='arming';
  const idle=r=>r&&!r.simulation&&r.status.read_only===true&&r.companion?.standalone&&
    !r.companion.active&&!r.car?.fitted&&r.car?.link!=='ok'&&!r.sentry;
  function end(why){
    if(!active())return;
    seq++;clearTimeout(timer);timer=null;
    if(motor)companion.suspend();
    record(['END',why,run?.read??0,run?.targets??0,run?.windows??0].join(','));
    text('bench-title',why);text('bench-result',segments?index+' / '+turnCases.length+' returned · stop requested':(motor?'Stop requested · ':'Motion stayed off · ')+(run?.read??0)+' reads');
    state='ended';motor=false;run=null;close.textContent='Close';
    document.body.classList.remove('bench-running');
  }
  function leave(){
    end('Replay ended');
    state='closed';panel.hidden=true;document.body.classList.remove('bench-open');
  }
  function beginTrip(now){
    run=new Playback(data,Feed);watch.reset();issued=0;commandAt=now;
    lastAt=lastYaw=null;previousCue='';spoken=-Infinity;mark=-1;previous=-1;
    state='running';begin=now;
    if(segments){
      index=0;phase='wait';quiet=0;since=now;
      text('bench-title','LIVE HEAD · TURN TEST');close.textContent='Stop test';
      record('BEGIN,segments,'+turnCases.length);
      return;
    }
    record('BEGIN,'+(motor?'motor':'screen')+','+data.last+','+data.count);
    text('bench-title',motor?'LIVE HEAD · RECORDED DRIVE':'MOTION OFF · RECORDED DRIVE');
    close.textContent=motor?'Stop head and replay':'Stop replay';
  }
  open.onclick=async e=>{
    if(!e.isTrusted||state!=='closed'||!visible()||!idle(latest))return;
    segments=false;state='loading';panel.hidden=false;open.hidden=true;
    document.body.classList.add('bench-open');
    text('bench-title','Work to home · bench only');text('bench-clock','');
    text('bench-values','Loading local recording…');text('bench-result','');
    turns.hidden=preview.hidden=live.hidden=true;close.textContent='Close';$('bench-meter').value=0;
    try{
      const [src,lib]=await Promise.all([import('./drive-data.mjs'),import('./bench-feed.mjs')]);
      if(state!=='loading')return;
      data=src.default;Feed=lib.VehicleFeed;
      state='menu';turns.hidden=preview.hidden=live.hidden=false;
      text('bench-values',clock(data.last)+' · '+data.count+' reads · live camera');
      text('bench-result','Live head requires stable power, a clear sweep and supervision. Screen only sends no motion.');
    }catch{leave();}
  };
  function select(e,real,short=false){
    if(!e.isTrusted||state!=='menu'||!visible()||!idle(latest)||companion.owned())return;
    segments=short;const now=performance.now();
    turns.hidden=preview.hidden=live.hidden=true;motor=real;boot=latest.status.controller?.boot;
    close.textContent='Cancel';document.body.classList.add('bench-running');
    if(!motor){beginTrip(now);return;}
    state='preparing';until=now+10000;
    text('bench-title','Live head setup');text('bench-values','Switching to Driving mode');
    text('bench-result','Keep the whole sweep clear. Stay at the tablet.');
    if(latest.companion.mode!=='driving')companion.driving();
  }
  preview.onclick=e=>select(e,false);
  live.onclick=e=>select(e,true);
  turns.onclick=e=>select(e,true,true);
  close.onclick=leave;
  $('behavior-stop').addEventListener('click',()=>end('Stopped'));
  $('behavior-cancel').addEventListener('click',()=>end('Cancelled'));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
  window.addEventListener('pagehide',leave);
  function turnStep(now,c,yaw,rtt){
    const [label,angle,duration]=turnCases[index],n=index+1;
    const elapsed=()=>Math.round(performance.now()-begin);
    const ready=c.state==='READY'&&Math.abs(yaw)<=1&&c.hall_active===true;
    const send=goal=>companion.benchView(goalFor(goal),()=>{if(id===seq)end('View unconfirmed');});
    const id=seq;
    record(['SAMPLE',elapsed(),n,phase,yaw.toFixed(3),c.state,c.hall_active?1:0,Math.round(rtt)].join(','));
    text('bench-clock','Turn '+n+' / '+turnCases.length+' · '+label);
    text('bench-values','Aim '+angle+'° · '+duration+' ms · head '+yaw.toFixed(1)+'°');
    text('bench-result',phase==='hold'?'Turning':phase==='return'?'Checking forward and Hall':'Waiting at home');
    if(now-since>16000&&phase!=='hold')return end('Home unconfirmed');
    if(phase==='wait'){
      quiet=ready?quiet+1:0;
      if(quiet<3||now-since<900)return;
      peak=0;quiet=0;phase='hold';changedAt=commandAt=performance.now();
      if(!send(angle))return end('View blocked');
      record(['AIM',elapsed(),n,angle,duration].join(','));
      // End the request on the original timing, independently of UI polling.
      // Only this return to forward uses a timer. Each next move requires
      // new controller reports, confirmed home and an active operator lease.
      timer=setTimeout(()=>{
        if(seq!==id||state!=='running'||!segments||phase!=='hold')return;
        const at=performance.now(),held=Math.round(at-changedAt);
        if(!visible()||!companion.owned()||held>duration+150||!send(0))return end('Return interrupted');
        phase='return';since=at;quiet=0;
        record(['BACK',elapsed(),n,held].join(','));
      },Math.max(0,duration-(performance.now()-changedAt)));
      return;
    }
    peak=Math.max(peak,Math.abs(yaw));
    if(phase==='hold'){
      if(now-changedAt>duration+150)return end('Playback stalled');
      if(now-commandAt>14000){
        if(!send(angle))return end('Refresh blocked');
        commandAt=now;
      }
      return;
    }
    quiet=ready?quiet+1:0;
    if(quiet<3||now-since<750)return;
    if(peak<.2||angle===180&&peak<179)return end('Turn unconfirmed');
    record(['HOME',elapsed(),n,peak.toFixed(3),yaw.toFixed(3),quiet].join(','));
    index++;run.windows=index;run.targets=index*2;$('bench-meter').value=index/turnCases.length;
    if(index===turnCases.length)return end('Turns complete');
    phase='wait';since=now;quiet=0;
  }
  function step(r,rtt,videoAge,obs){
    latest=r;
    const now=performance.now(),b=r.companion,c=r.status.controller;
    const openable=state==='closed'&&idle(r)&&visible()&&!companion.owned();
    if(open.hidden===!!openable)open.hidden=!openable;
    if(!active())return;
    if(!visible()||r.simulation||!r.status.read_only||!b?.standalone||r.car?.fitted||r.car?.link==='ok'||
       r.sentry||r.mode?.alert||!c||c.boot!==boot||c.faults?.length||r.status.alerts?.some(a=>a.severity==='critical'))
      return end(c?.faults?.includes('reference')?'Reference fault':'Station changed');
    if(!motor&&(b.active||companion.owned()))return end('Motion changed');
    const frame=r.camera?.frame_age_ms;
    if(motor){
      if(b.issue||!valid(c.age_ms)||c.age_ms+rtt>350||!c.sensors_valid||!c.hall_ready||c.reference_warning||
         !valid(frame)||frame+rtt>750||r.status.camera.status!=='observing'||videoAge>1500||rtt>300)
        return end('Check live feedback');
      if(state==='preparing'){
        if(now>until||b.active||companion.owned())return end('Setup expired');
        if(b.mode==='driving'){
          state='arming';until=now+90000;
          text('bench-values','Tap Start head at bottom right, then confirm.');
          text('bench-result',segments?'Clear the full circle for homing, short turns and one rear view.':'Homing can turn a full circle. After home the 38 minute drive starts automatically.');
        }
        return;
      }
      if(b.mode!=='driving'||!b.available)return end('Mode changed');
      if(state==='arming'){
        if(now>until)return end('Start expired');
        if(!b.active)return;
        if(!companion.owned())return end('Other operator');
        state='homing';until=now+95000;
        close.textContent='Stop head and replay';text('bench-title','Referencing live head');
        text('bench-values','Waiting for the home reference');
        text('bench-result','No driving commands until forward is confirmed.');
      }
      if(!b.active||!companion.owned())return end('Supervision ended');
      if(state==='homing'){
        if(now>until)return end('Home timeout');
        if(!c.reference_valid||c.state!=='READY'||!valid(c.yaw_deg)||Math.abs(signed(c.yaw_deg))>1)return;
        beginTrip(now);
      }
      if(!c.reference_valid||!valid(c.yaw_deg)||!['PANNING','READY','CENTERING'].includes(c.state))return end('Reference lost');
    }
    const ms=Math.floor(now-begin);
    if(previous>=0&&ms-previous>900&&motor)return end('Playback stalled');
    previous=ms;
    const yaw=motor?signed(c.yaw_deg):0;
    if(segments)return turnStep(now,c,yaw,rtt);
    const rate=lastAt==null||now<=lastAt||c.state==='READY'?0:Math.max(-V,Math.min(V,signed(yaw-lastYaw)*1000/(now-lastAt)));
    lastYaw=yaw;lastAt=now;
    const {car,cue,goal,changed}=run.tick(ms,{heading:yaw,rate,valid:true,referenced:true,age:(rtt+c.age_ms)/1000},
      rtt,valid(frame)?frame+rtt:Infinity);
    if(cue&&cue!==previousCue)react(cue==='left'?-1:1);
    previousCue=cue;
    if(motor&&(goal!==issued||goal!==0&&now-commandAt>14000)){
      const id=seq;
      if(!companion.benchView(goal,()=>{if(seq===id)end('View unconfirmed');}))return end('View blocked');
      issued=goal;commandAt=now;
    }
    const alert=watch.update({...r,car},obs,rtt,false);
    if(alert.speech&&now-spoken>5000&&activeSpeech()){
      watch.announced(alert.speech);spoken=now;
      reply('Replay. '+alert.speech+'.');
      record(['ALERT',ms,alert.speech].join(','));
    }
    const label=cue||car.indicator||'—',speed=valid(car.speed_kph)?Math.round(car.speed_kph*.621371)+' mph':'—';
    text('bench-clock',clock(Math.min(data.last,ms))+' / '+clock(data.last));
    $('bench-meter').value=Math.min(1,ms/data.last);
    text('bench-values',(car.gear??'—')+'   ·   '+speed+'   ·   '+label+'   ·   '+run.read+' reads');
    text('bench-result','Aim '+signed(goal)+'°   ·   '+(motor?'Head '+yaw.toFixed(1)+'°':'Forward reference assumed')+
      (alert.line?'\n'+alert.line:''));
    if(changed||cue||ms-mark>=1000||c.state!=='READY'&&motor){
      record(['TRACE',ms,run.read,car.gear??'-',cue??'-',goal,motor?yaw.toFixed(2):'-',c.state,
        Math.round(rtt),valid(frame)?frame:'-',valid(videoAge)?Math.round(videoAge):'-',changed?1:0].join(','));
      mark=ms;
    }
    if(ms>=data.last){
      if(!motor||c.state==='READY'&&Math.abs(yaw)<=1)end('Replay complete');
      else if(ms>data.last+15000)end('Forward unconfirmed');
    }
  }
  return {update(...args){try{step(...args);}catch{end('Playback fault');}},
    leave,offline(){latest=null;open.hidden=true;end('Link lost');}};
}
