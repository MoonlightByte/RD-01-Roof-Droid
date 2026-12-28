// RD01 attention policy. All times come from the Pi's monotonic clock.
// Only the optional port owns a controller. Preview uses the same decisions.
import {DeskTracking} from './desk-tracking.mjs';
import {Amber} from './amber.mjs';
import {FaultRecovery} from './fault-recovery.mjs';
import {SentryRest} from './sentry-rest.mjs';
import {randomBytes} from 'node:crypto';
import {CAMERA_FOV_DEG,watchCue} from '../public/copilot.mjs';

const key=()=>randomBytes(16).toString('hex');
const modes=['desk','parked','driving','sentry'];
const angle=n=>((n+540)%360)-180;
const clamp=(n,limit)=>Math.max(-limit,Math.min(limit,n));
const social=m=>m==='desk'||m==='parked';
const driving=car=>car?.state==='under_way'||car?.speed_kph>0||Boolean(car?.gear&&car.gear!=='P');
const fresh=car=>car?.link==='ok'&&car.values_assumed===false&&Number.isFinite(car.age_ms)&&car.age_ms>=0&&car.age_ms<=1500;
const confirmedPark=car=>fresh(car)&&car.state==='parked'&&car.gear==='P'&&car.speed_kph===0;
// No vehicle input is different from a stationary or locked vehicle.
const standalone=car=>!car||(!car.state&&!car.gear&&car.speed_kph==null&&
  ['not_set_up','unavailable','no_dongle'].includes(car.link));
const fail=message=>{throw Error(message);};

export class Companion {
  constructor(station,{port=null,random=Math.random,lights=Math.random}={}){
    this.station=station;this.now=station.clock;this.port=port;this.random=random;
    this.mode='driving';this.events=[];this.serial=0;this.reason=null;this.session=null;
    this.sawVehicle=false;this.deskRequested=false;this.asleepSince=null;this.heldAt=-Infinity;
    this.amber=new Amber(lights);
    this.faults=new FaultRecovery({clock:this.now,log:text=>station.log(text),record:entry=>station.faultLog?.(entry),
      restart:boot=>this.port?.restart?.(boot)});
    this.rest=new SentryRest({clock:this.now,log:text=>station.log(text),camera:on=>station.cameraPower?.(on)});
    this.motionOn=null; // The controller boot for which a tablet last said motion is on.
    this.exit='none';this.reset();this.state='driving';
  }
  reset(){
    const now=this.now();
    this.attended=now;this.next=now+this.delay();this.glances=0;this.plan=[];
    this.tracker=new DeskTracking();
    this.followAt=now;this.lastCall=-Infinity;this.lastSeen=-Infinity;
    this.asleep=false;this.greeted=false;this.present=false;this.hits=0;
    this.lastFrame=null;this.person=null;this.stillSince=null;this.pendingSleep=false;
    this.roadView=null;this.assisting=false;this.target=null;this.nextSweep=now;this.patrol=0;this.lastHello=-Infinity;this.cue=null;this.lastTarget=0;this.prepared=null;
  }
  delay(){return (this.mode==='desk'?18000:40000)+Math.floor(this.random()*23000);}
  emit(kind,text,deg=0){
    this.cue={id:++this.serial,kind,text,deg,at:this.now()};
    if(kind==='sighting'||kind==='attention'||kind==='stop'){
      this.events.push({at:this.cue.at,text});if(this.events.length>8)this.events.shift();
    }
  }
  change(mode,automatic=false){
    if(!modes.includes(mode))fail('Unknown behavior');
    if(this.mode===mode)return;
    const transfer=automatic&&this.session&&!this.session.own&&this.mode!=='desk'&&mode!=='desk'&&
      fresh(this.station.car?.snapshot())&&this.session.ready;
    if(!transfer)this.stop('Mode changed');
    const priorTarget=this.target;
    this.reset();
    if(transfer){
      this.session.usingCar=true;
      this.target=priorTarget;
      if(mode==='parked')this.plan=[{deg:0}];
    }
    this.mode=mode;this.next=this.now()+this.delay();this.reason=null;
    this.state=social(mode)?'checking':mode;
    this.station.log('RD01 mode · '+mode);
  }
  follow(){
    const {mode,car}=this.station,vehicle=car?.snapshot();
    // Keep the independent station mode conservative. Never infer Park, a
    // driver exit or a new motor session from an absent Bluetooth adapter.
    if(vehicle?.link==='ok'||vehicle?.state||mode.source==='car'||driving(vehicle)){
      this.sawVehicle=true;this.deskRequested=false;
    }
    if(!confirmedPark(vehicle)||vehicle.driver_present===true)this.exit='none';
    else if(vehicle.driver_door_open===true)this.exit='opened';
    else if(vehicle.driver_door_open===false&&this.exit==='opened')this.exit='closed';
    const away=confirmedPark(vehicle)&&vehicle.locked===true&&vehicle.driver_door_open===false&&
      (vehicle.driver_present===false||vehicle.driver_present==null&&this.exit==='closed');
    if(mode.value!=='under_way')this.deskRequested=false;
    // A car that has been silent for a while is asleep, whatever the starting
    // mode says. Only a choice made since then can overrule it.
    if(vehicle?.state!=='asleep')this.asleepSince=null;
    else this.asleepSince??=this.now();
    const dormant=this.asleepSince!==null&&this.now()-this.asleepSince>=5000&&
      (['default','car'].includes(mode.source)||!(mode.set_mono_ms>=this.asleepSince));
    if(standalone(vehicle)&&mode.source!=='car'&&mode.value==='under_way'&&
       (this.deskRequested||mode.source==='default'&&!this.sawVehicle)){
      this.change('desk',true);
    }else if(driving(vehicle)||mode.value==='under_way'&&!dormant)this.change('driving',true);
    else if(mode.value==='asleep'||vehicle?.state==='asleep'||away)this.change('sentry',true);
    else if(this.mode==='driving'||this.mode==='desk'&&!standalone(vehicle)||
            this.mode==='sentry'&&confirmedPark(vehicle)&&!vehicle.locked){
      this.change('parked',true);
    }
  }
  select(mode){
    if(!modes.includes(mode))fail('Unknown behavior');
    const v=this.station.car?.snapshot();
    if(mode!=='driving'&&driving(v))fail('Vehicle in motion or out of Park');
    if(mode==='desk'&&!standalone(v))fail('Desk requires a standalone droid');
    if(this.station.mode.source==='car'){
      if(mode!=='driving'&&this.station.mode.value==='under_way')fail('Car state takes priority');
      if(mode!=='sentry'&&mode!=='driving'&&this.station.mode.value==='asleep')fail('Car is asleep');
    }else this.station.setMode(mode==='driving'||mode==='desk'?'under_way':'parked');
    this.deskRequested=mode==='desk';
    this.change(mode);
  }
  inputs(){
    const now=this.now(),s=this.station.store.snapshot(),c=s.controller,f=this.station.store.camera;
    const camera=s.camera.status==='observing'&&f?.inference_valid&&now>=f.published_mono_ms&&now-f.published_mono_ms<=750;
    const motor=this.port?.driver(),car=this.station.car?.snapshot();
    let issue=null;
    if(!c||c.age_ms>350)issue='Controller link stale';
    else if(c.faults?.length===1&&c.faults[0]==='driver'){
      const f=motor?.boot===c.boot?motor.first_error:null;
      const retry=motor?.boot===c.boot?motor.recovery:null;
      issue=motor?.overtemp?'Motor driver overheated':
        retry?.phase==='locked'?'Driver locked · inspect the connection':
        retry?.phase==='checking'?'Checking driver link · '+retry.samples+'/10':
        retry?.phase==='waiting'?motor.first_error?.echo===false&&motor.first_error.bytes===0?
          'Driver data line dead · retrying':
          motor.first_error?.echo?'Motor driver not answering · retrying':'Waiting for motor driver · motion off':
        f?.register===2&&[2,3].includes(f.code)&&f.at_ms<=2000&&c.state==='HARD_FAULT'?
          'Driver did not answer at startup · motion off':'Motor driver fault · motion off';
    }
    else if(c.faults?.length||c.reference_warning||!c.sensors_valid||!c.hall_ready)issue='Check controller and Hall sensor';
    else if(!c.temperature_valid||!Number.isFinite(c.temperature_c)||c.temperature_c<0||c.temperature_c>(c.onchip_temperature?40:45))issue='Controller temperature gate';
    else if(motor&&(!motor.ok||motor.otpw||motor.overtemp||motor.communication_fault))issue='Driver warning';
    else if(!camera)issue=this.rest.off?'Low power watch · a knock wakes the camera':'Waiting for fresh vision';
    else if(c.state==='UNCOMMISSIONED')issue='Commissioning required';
    if(c?.state==='HARD_FAULT'&&c.age_ms<=350){
      const {state,from}=this.faults.snapshot();
      if(state==='short')issue='Motor driver reports a short · inspect the wiring';
      else if(state==='stopped'&&from.length)issue='Fault came back after '+from.length+' restarts · inspect the head';
    }
    let blocked=issue;
    if(!blocked){
      if(this.mode==='desk'&&!standalone(car))blocked='Standalone droid required';
      else if(this.mode==='sentry'&&!(confirmedPark(car)&&car.locked===true)&&!(this.session?.own||this.mayLook(car,c,motor)))blocked='Quiet watch · no patrol';
      else if(this.session?.usingCar&&!fresh(car))blocked='Vehicle feed stale';
      else if(!this.port)blocked='Screen only · passive monitor';
      else if(!motor||motor.boot!==c.boot||!this.port.qualified())blocked='Waiting for live driver and calibration';
      else if(this.station.guard||this.station.liveBench?.())blocked='Operator in control';
    }
    return {now,c,f,car,camera,issue,blocked};
  }
  // One look around after a knock, with nobody at the tablet. Only while a tablet
  // left motion on for this controller boot, and never after a driver fault in it.
  mayLook(car,c,motor){
    return this.rest.looking&&!!c&&this.motionOn===c.boot&&!driving(car)&&!(motor?.recovery?.count>0);
  }
  lookAround(x){
    const s=this.session;
    if(s?.own){
      if(s.ready&&!s.waiting&&x.now-this.settledAt>=1800){
        if(s.stops.length)this.turn({deg:s.stops.shift(),kind:'patrol',text:'Checking the knock'},x);
        else this.stop('Look finished');
      }
      return;
    }
    if(s||this.light||!this.mayLook(x.car,x.c,this.port?.driver())||this.ready(x))return;
    this.rest.lookUntil=-Infinity;
    this.amber.pause(this.port,x.now+600);
    const {lease}=this.port.control.acquire({motion_enabled:true});
    this.session={lease,token:key(),boot:x.c.boot,until:x.now+90000,ready:false,usingCar:false,own:true,stops:[90,180,270,0]};
    this.plan=[];this.reason=null;this.state='referencing';this.station.log('Knock felt · looking around');
  }
  // CarLink.at advances on a successful vehicle reply, never on adapter voltage
  // alone. Presence is enough to begin supervised homing. Directional cues
  // still require the separate verified-signal checks in watchCue().
  vehicleLive(x){
    const link=this.station.car,v=x.car;
    return !this.station.simulation&&link?.focused===true&&v?.fitted===true&&
      !v.simulated&&!v.busy&&!v.paused&&v.link==='ok'&&Number.isFinite(link.at)&&
      x.now>=link.at&&x.now-link.at<=1500;
  }
  vehicleReady(x){
    return this.mode==='driving'&&this.vehicleLive(x)&&!this.station.alert&&
      !this.light&&!this.lampBusy(x)&&!this.ready(x);
  }
  // RD01's own glow never holds up a start. The Pico drops it on ENABLE.
  lampBusy(x){return !!x.c?.lamp_enabled&&!this.amber.owns(x.now);}
  ready(x){
    if(x.blocked)return x.blocked;
    if(this.asleep||this.pendingSleep)return 'Wake RD01 first';
    if(this.session)return 'Motion active';
    if(!['READY','HALTED','UNHOMED'].includes(x.c.state)||!this.port.control.snapshot().can_acquire)return 'Waiting for steady telemetry';
    return null;
  }
  lightReady(x){
    return !this.session&&!this.prepared&&!x.blocked&&this.mode==='desk'&&standalone(x.car)&&
      [8,9].includes(this.port?.driver()?.firmware)&&['HALTED','UNHOMED'].includes(x.c?.state);
  }
  lightOff(){
    this.amber.off(this.port);
    if(this.light){
      this.light=null;
      try{this.port.light(0);}catch{/* Pico expires the independent light timer. */}
    }
  }
  stop(reason){
    this.lightOff();
    this.prepared=null;this.plan=[];this.pendingSleep=false;this.tracker=new DeskTracking();
    if(!this.session)return;
    this.session=null;this.target=null;this.roadView=null;this.assisting=false;this.reason=reason;
    const control=this.port.control;
    // release() normally sends CENTRE. An interruption must never request a new turn.
    control.revoke(reason,false);
    try{control.command({action:'STOP',request_id:key()});}
    catch{control.revoke(reason,false);this.reason=reason+' · stop unconfirmed';}
    this.emit('stop',this.reason);this.station.log('Companion stopped · '+this.reason);
  }
  request(body){
    const {action,token}=body??{};
    if(action==='light-off'){this.lightOff();return {requested:true};}
    if(action==='motion'){
      const boot=this.station.store.snapshot().controller?.boot;
      if(typeof body.enabled!=='boolean'||!boot)fail('Controller unavailable');
      this.motionOn=body.enabled?boot:null;
      if(!body.enabled&&this.session?.own)this.stop('Motion off');
      return {motion_on:body.enabled};
    }
    if(action==='wake'&&this.rest.off){this.rest.wake('tablet');return {state:'watching'};}
    if(action==='stop'){this.stop('Operator stop');this.amber.pause(this.port,this.now()+1200);return {requested:true};}
    this.tick();
    const x=this.inputs(),now=x.now;
    if(action==='light'||action==='light-keep'){
      const n=body.percent;
      if(!this.lightReady(x)||!Number.isInteger(n)||n<1||n>100)fail('Requires idle desk, Motion 08 or 09 and 1–100 percent');
      if(action==='light'){
        const busy=this.lampBusy(x);
        this.amber.off(this.port);
        if(this.light||busy||body.confirm!==true)fail('Confirm an idle lamp test');
        const id=this.port.light(n*10);
        this.light={id,token:key(),boot:x.c.boot,until:now+650,limit:now+29500};
        return {token:this.light.token,requested:true};
      }
      if(!this.light||token!==this.light.token)fail('Light session ended');
      this.port.light(n*10,this.light.id);
      this.light.until=now+650;
      return {requested:true,reported:!!x.c.lamp_enabled};
    }
    if(action==='mode'){this.select(body.mode);this.tick();return {mode:this.mode};}
    const vehicle=action==='vehicle-prepare'||action==='vehicle-start';
    if(vehicle||action==='prepare'||action==='start'){
      if(this.light||this.lampBusy(x))fail('Stop the lamp test before motion');
      const why=this.ready(x);if(why)fail(why);
      if(vehicle&&(!this.vehicleReady(x)||body.boot!==x.c.boot))fail('Live vehicle start unavailable');
      if(action==='prepare'||action==='vehicle-prepare'){
        if(vehicle&&this.prepared)fail('Another start is pending');
        this.prepared={token:key(),boot:x.c.boot,until:now+7000,vehicle,at:now};
        return {token:this.prepared.token};
      }
      const p=this.prepared;this.prepared=null;
      if(!p||p.vehicle!==vehicle||token!==p.token||p.boot!==x.c.boot||now>=p.until)fail(vehicle?'Start expired':'Confirm clear space again');
      if(vehicle){
        if(now-p.at<3000||this.station.car.at<=p.at)fail('Waiting for a new vehicle reply');
      }else if(body.clear!==true)fail('Confirm clear space again');
      // Let ENABLE and its reply have the link to themselves.
      this.amber.pause(this.port,now+600);
      const {lease}=this.port.control.acquire({motion_enabled:true});
      this.tracker=new DeskTracking();
      this.session={lease,token:key(),boot:x.c.boot,until:now+750,ready:false,vehicle,usingCar:fresh(x.car)};
      this.plan=[];this.reason=null;this.attended=now;this.state='referencing';
      this.station.log(vehicle?'Vehicle start · tablet supervising':'Companion enabled by operator');
      return {token:this.session.token};
    }
    if(action==='keep'){
      if(!this.session||token!==this.session.token)fail('Motion session ended');
      this.session.until=now+750;return {active:true};
    }
    if(this.session&&this.session.token!==token)fail('Another tablet is supervising');
    if(action==='view'){
      if(!this.session?.ready)fail('Enable head motion and wait for home');
      const views={left:270,right:90,rear:180,front:0,door:210};
      const deg=Object.hasOwn(views,body.view)?views[body.view]:body.bearing;
      if(!Number.isInteger(deg)||deg<0||deg>=360)fail('Unknown view');
      if(watchCue(x.car,false))fail('A vehicle cue is active');
      this.tracker=new DeskTracking();
      this.roadView={deg,until:now+20000};this.plan=[];this.attended=now;
      this.tick();return {view:body.view??String(deg)+' degrees'};
    }
    if(!social(this.mode))fail('Choose Desk or Parked');
    this.roadView=null;
    if(action==='sleep'){
      this.amber.explicitSleep=true;
      this.amber.off(this.port);
      this.tracker=new DeskTracking();this.plan=[];this.pendingSleep=true;
    }else if(['wake','call','survey'].includes(action)){
      if(x.issue)fail(x.issue);
      this.amber.explicitSleep=false;
      this.attended=now;this.asleep=false;this.pendingSleep=false;this.next=now+this.delay();
      if(action==='survey'){this.tracker=new DeskTracking();this.survey();}
      else if(action==='call'&&now-this.lastCall>=8000){
        this.lastCall=now;
        const bearing=this.mode==='desk'&&this.session?.ready?angle(x.c.yaw_deg):0;
        this.plan=[{deg:bearing+(this.random()<.5?-5:5),kind:'answer',text:'Listening'},
          {deg:bearing,kind:'answer',wait:900,text:'Listening'}];
      }else if(action==='wake')this.emit('wake','Ready when you are.');
    }else fail('Unknown companion request');
    this.tick();return {state:this.state};
  }
  observe({f,camera,now,c}){
    if(!camera){this.hits=0;this.person=null;this.stillSince=null;return;}
    if(this.lastFrame?.source===f.source&&this.lastFrame.sequence===f.sequence)return;
    const old=this.lastFrame;this.lastFrame={source:f.source,sequence:f.sequence,at:f.published_mono_ms};
    let box,offset;
    if(this.mode==='desk'){
      const person=this.tracker.sample(f,Number.isFinite(c.yaw_deg)?c.yaw_deg:0);
      box=person?.box;offset=person?person.offset/CAMERA_FOV_DEG:null;
      this.hits=person?3:0;
    }else{
      box=f.detections.filter(d=>d.name==='person'&&d.confidence>=.65)
        .sort((a,b)=>b.w*b.h-a.w*a.h)[0];
      offset=box?box.x+box.w/2-.5:null;
      const same=box&&old?.source===f.source&&f.sequence>old.sequence&&f.published_mono_ms-old.at<=850&&
        this.hits&&Math.abs(offset-this.offset)<.21;
      this.hits=box?(same?this.hits+1:1):0;
    }
    this.offset=offset;
    this.person=null;
    if(this.hits>=3){
      const arrived=!this.present;
      this.present=true;this.person=box;this.lastSeen=now;this.stillSince??=now;
      if(arrived&&this.mode==='sentry')this.emit('sighting','Person entered view');
      if(social(this.mode)&&!this.pendingSleep){
        if(arrived&&this.asleep){this.asleep=false;this.emit('wake','Welcome back.');}
        if(!this.asleep){
          this.attended=now;
          if(arrived){this.plan=[];this.next=now+this.delay();}
          if(box.h>=.28&&now-this.stillSince>=1500&&now-this.lastHello>=60000){
            this.lastHello=now;this.emit('attention','I see you.',Math.sign(offset)*10);
          }
        }
      }
    }else{
      this.stillSince=null;
      if(now-this.lastSeen>3000)this.present=false;
    }
  }
  survey(){
    const edge=(this.random()<.5?-1:1)*(this.mode==='desk'?22:13);
    this.plan=[{deg:edge,kind:'survey',text:'Checking the room'},{deg:-edge,wait:2400},{deg:0,wait:1900}];
    this.next=this.now()+this.delay();
  }
  motion(x){
    this.redirectDesk=false;
    const s=this.session;if(!s)return true;
    const {c,now,blocked}=x,control=this.port.control;
    if(s.vehicle&&!this.vehicleLive(x)){this.stop('Vehicle feed lost');return false;}
    if(blocked||now>=s.until||s.boot!==c.boot||control.lease?.id!==s.lease){
      this.stop(blocked??(now>=s.until?'Tablet supervision lost':'Controller session lost'));return false;
    }
    try{control.renew(s.lease);}catch{this.stop('Controller lost');return false;}
    const status=control.snapshot(),op=status.operation;
    if(s.ready&&(!c.reference_valid||!Number.isFinite(c.yaw_deg)||!['READY','PANNING','CENTERING'].includes(c.state))){
      this.stop('Reference lost');return false;
    }
    if(!status.actions.yaw)return false;
    // A new traffic view can redirect an acknowledged turn through the Pico's
    // normal acceleration curve. Never overlap unacknowledged commands.
    if(s.waiting&&op?.request_id===s.waiting&&op.status==='accepted'&&c.state==='PANNING'){
      const next=watchCue(x.car,false)?.angle??this.roadView?.deg??(this.mode==='driving'?0:null);
      this.redirectDesk=next===null&&['follow','search','glance','survey'].includes(s.turnKind);
      if(next!==null&&next!==this.target){
        this.turn({deg:next,kind:'road',text:'View changed',retarget:true},x);
      }
      return false;
    }
    if(c.state!=='READY')return false;
    if(s.waiting){
      if(op?.request_id!==s.waiting||['failed','uncertain','rejected','superseded'].includes(op.status)){
        this.stop('Turn unconfirmed');return false;
      }
      if(op.status!=='completed')return false;
      s.waiting=null;this.target=null;this.settledAt=now;
    }
    if(!s.ready){
      this.tracker=new DeskTracking();
      s.ready=true;this.settledAt=now;this.attended=now;this.next=now+this.delay();
      this.emit('wake','Home reference confirmed.');
      if(Math.abs(angle(c.yaw_deg))>1)this.plan=[{deg:0}];
    }
    return true;
  }
  turn({deg,kind='glance',text='Looking around',retarget=false},x){
    // Only idle glances and the gentler Parked gestures stay near forward.
    const full=this.mode==='desk'&&['follow','search','answer'].includes(kind);
    const target=Math.round(social(this.mode)&&kind!=='road'&&!full?clamp(deg,this.mode==='desk'?32:18):deg);
    if(!Number.isFinite(target)||Math.abs(target)>360)return;
    if(this.session){
      if(!retarget&&Math.abs(angle(target-x.c.yaw_deg))<1){this.lastTarget=target;return;}
      try{
        const id=key();
        this.port.control.command({action:'YAW',lease:this.session.lease,request_id:id,argument_mdeg:((target+360)%360)*1000});
        this.session.waiting=id;this.session.turnKind=kind;this.target=target;
      }catch{this.stop('Turn declined');return;}
    }
    this.lastTarget=target;this.emit(kind,text,target);this.settledAt=x.now;
  }
  tick(){
    this.follow();
    this.faults.update(this.station.store.snapshot().controller,this.port?.driver(),this.station.autoRestart===true&&!!this.port?.restart);
    const x=this.inputs();
    this.rest.update({sentry:this.mode==='sentry',bump:this.port?.bump?.()??null,person:this.present,moving:!!this.session});
    this.behave(x);
    if(!this.asleep&&!this.pendingSleep)this.amber.explicitSleep=false;
    this.amber.tick(this,x);
    this.steady(x);
  }
  // Hold the head against the wind while driving, on car power. At home the
  // Pico rests the motor because its Hall sensor can see the head there.
  steady({now,c,car,blocked}){
    const parked=car?.link==='ok'&&car.gear==='P';
    if(!this.session?.ready||blocked||this.mode!=='driving'||parked||!c.reference_valid||
       !Number.isFinite(c.yaw_deg)||Math.abs(angle(c.yaw_deg))<1.5||now-this.heldAt<400)return;
    this.heldAt=now;
    try{this.port.hold?.();}catch{/* The Pico releases the motor by itself. */}
  }
  behave(x){
    const {now,c,issue}=x;
    if(this.light&&(!this.lightReady(x)||c.boot!==this.light.boot||
       now>=this.light.until||now>=this.light.limit))this.lightOff();
    // A confirmation must not span an outage, even if status becomes
    // healthy one poll before the diagnostic recovery page arrives.
    if(this.prepared&&(x.blocked||(this.prepared.vehicle&&!this.vehicleReady(x))||this.prepared.boot!==c?.boot||now>=this.prepared.until))this.prepared=null;
    const ready=this.motion(x);
    const motor=this.port?.driver(),link=motor?.recovery;
    if(link?.phase==='restored'&&motor.boot===c?.boot&&!c.faults?.length&&c.state==='UNHOMED'&&
       !this.session&&this.rejoined!==c.boot+'/'+link.count){
      this.rejoined=c.boot+'/'+link.count;
      this.prepared=null;this.tracker=new DeskTracking();this.attended=now;
      this.reason='Driver reconnected · start to home';
      this.station.log(this.reason);
    }
    const cue=watchCue(x.car,false);
    if(this.mode==='driving'||cue||this.roadView||this.assisting){
      this.state=issue?'checking':this.mode==='driving'?'driving':'viewing';
      if(cue){this.roadView=null;this.plan=[];if(this.session)this.session.usingCar=true;}
      if(this.roadView&&this.roadView.until<=now)this.roadView=null;
      const desired=cue?.angle??this.roadView?.deg??0;
      if(this.session&&ready){
        this.turn({deg:desired,kind:'road',text:cue?.name??'Camera view'},x);
      }
      this.assisting=!!(cue||this.roadView);
      return;
    }
    if(issue){this.tracker=new DeskTracking();this.hits=0;this.person=null;this.plan=[];this.stillSince=null;this.state=this.rest.off?'resting':'checking';return;}
    this.observe(x);
    // An assumed gear must not initiate automatic passenger gestures.
    if(this.mode==='parked'&&x.car?.fitted&&!confirmedPark(x.car)){
      this.state='manual';return;
    }
    if(this.mode==='sentry'){
      this.state='watching';
      this.lookAround(x);
      if(this.session&&!this.session.own&&ready&&now>=this.nextSweep&&!this.present){
        const deg=[90,180,270,0][this.patrol++%4];
        this.nextSweep=now+(deg===0?60000:12000);
        this.turn({deg,kind:'patrol',text:'Perimeter check'},x);
      }
      return;
    }
    if(this.mode==='desk'&&this.session?.ready&&(ready||this.redirectDesk)&&
       !this.pendingSleep&&!this.asleep&&!this.plan.length){
      const aim=this.tracker.aim(now,c.yaw_deg,this.target);
      if(aim){
        this.turn({...aim,retarget:this.redirectDesk},x);
        this.state=this.session?'turning':'stopped';return;
      }
    }
    if(!ready){this.state=this.session?.ready?'turning':this.session?'referencing':'stopped';return;}
    const idle=now-this.attended;
    // Enter rest once. Repeating the transition on every idle tick also
    // cancels the low-level sleeping lamp cue a few milliseconds after it starts.
    if(this.pendingSleep||idle>=300000&&(!this.asleep||this.session)){
      this.plan=[];
      if(!this.asleep&&(this.session?Math.abs(angle(c.yaw_deg))>1:this.lastTarget!==0)){
        this.state='settling';this.pendingSleep=true;this.turn({deg:0,kind:'rest',text:'Facing forward'},x);return;
      }
      this.stop('Resting');this.asleep=true;this.pendingSleep=false;
    }
    if(this.asleep){this.state='asleep';return;}
    if(!this.greeted){this.greeted=true;this.emit('wake','Hello. Systems checked.');}
    this.state=this.person?'attentive':idle>=110000?'quiet':'curious';
    if(this.plan.length){
      const step=this.plan[0];
      if(!step.wait||now-this.settledAt>=step.wait)this.turn(this.plan.shift(),x);
      return;
    }
    if(this.present||this.tracker.search){
      if(this.mode==='parked'&&this.person&&Math.abs(this.offset)>.105&&now>=this.followAt&&now-(this.settledAt??0)>1200){
        const delta=clamp(this.offset*CAMERA_FOV_DEG,12);
        this.turn({deg:(this.session?angle(c.yaw_deg):0)+delta,kind:'follow',text:'Person in view'},x);
        this.followAt=now+6000;
      }
      return;
    }
    if(this.lastTarget!==0&&now-this.settledAt>3500){this.turn({deg:0},x);return;}
    if(now<this.next||idle>=110000)return;
    if(++this.glances%3===0){this.survey();return;}
    const dir=this.random()<.5?-1:1;
    this.plan=[{deg:dir*(7+Math.floor(this.random()*8))},{deg:0,wait:1300+this.random()*1300}];
    this.next=now+this.delay();
  }
  snapshot(){
    const x=this.inputs();
    return {amber:this.amber.pattern,lighting:this.amber.snapshot(),vehicle_ready:this.vehicleReady(x),mode:this.mode,state:this.state,standalone:standalone(x.car),active:!!this.session,available:!!this.port,target_deg:this.target,
      tracking:this.mode==='desk'&&!x.issue&&!this.pendingSleep&&!this.asleep&&!this.roadView?
        this.tracker.status(x.now):null,
      blocked:this.session?null:this.ready(x),issue:x.issue,reason:this.reason,recovery:this.faults.snapshot(),
      motion_on:this.motionOn!==null&&this.motionOn===x.c?.boot,rest:this.rest.snapshot(),
      cue:this.cue,events:this.events.slice(-3)};
  }
}
