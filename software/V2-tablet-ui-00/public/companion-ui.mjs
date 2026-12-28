// Motion Off holds until the droid boots again. Commands, clearance and sessions never persist.
const $=id=>document.getElementById(id);
const labels={desk:'Desk',parked:'Parked',driving:'Driving',sentry:'Sentry'};
const states={manual:'Manual views',checking:'Self check',curious:'Curious',attentive:'Attentive',quiet:'Resting',
  asleep:'Sleeping',referencing:'Finding home',settling:'Returning forward',turning:'Turning',
  driving:'Driver assistance',viewing:'Camera view',watching:'Watching quietly',stopped:'Stopped'};
const wording={desk:'Glances, voice and attention',parked:'Passenger interaction',driving:'Navigation and vehicle cues',sentry:'Quiet watch · no recording'};
const commands={'wake up':'wake','go to sleep':'sleep','look around':'survey'};

export function attachCompanion({paired,blocked,say,reply,react,greet,vehicleStart=()=>false}){
  function writeLabel(id,value){const node=$(id);if(node.textContent!==value)node.textContent=value;}
  let controller=null,state=null,prepared=null,session=null,epoch=0,busy=false,keeping=false;
  let updated=-Infinity,started=-Infinity,lastCue='',details=false,expiry;
  let confirming=false,alerted=false;
  const confirm=$('behavior-confirm'),power=$('deck-power');
  const preference='rd01-vehicle-motion';
  // offBoot is the droid boot in which the driver switched motion off.
  let offBoot=null,starting=null,heldBoot=null,lastBoot=null,fails=0,retryAt=0,tapUntil=0,wanted=null;
  try{offBoot=localStorage.getItem(preference);}catch{}
  if(offBoot==='on')offBoot=null;
  let enabled=offBoot===null,tellAt=0;
  function setEnabled(value){
    enabled=value;offBoot=value?null:lastBoot??'off';
    try{if(value)localStorage.removeItem(preference);else localStorage.setItem(preference,offBoot);}
    catch{say('Motion setting could not be saved.');}
    armButtons();
  }
  // Three head sessions ended by the droid in a row wait for a tap. Anything else retries.
  function failed(){
    if(++fails>=3)heldBoot=lastBoot;else retryAt=performance.now()+5000;
  }
  // Private replay still needs its original deliberate two-tap confirmation.
  const replay=()=>document.body.classList.contains('bench-running')&&
    $('bench-title').textContent==='Live head setup';
  function armButtons(){
    const show=!!state?.available&&!state.active&&!session&&!starting;
    const disabled=!show||busy||confirming||alerted||!!state?.blocked||!!state?.issue||!usable();
    const arm=$('behavior-arm');
    if(arm.hidden===show)arm.hidden=!show;
    if(arm.disabled!==disabled)arm.disabled=disabled;
    const manual=replay(),fault=alerted||!!controller?.faults?.length;
    const tone=fault?'issue':manual?'idle':!enabled||heldBoot?'off':'auto';
    const label=manual?'START HEAD':fault?'HEAD FAULT':!enabled?'MOTION OFF':
      starting?'STARTING':heldBoot?'PAUSED':'AUTO ON';
    const remaining=starting?.at==null?3:Math.max(0,Math.ceil((starting.at+3000-performance.now())/1000));
    const detail=manual?'Live test':fault?(enabled?'Auto on':'Auto off'):!enabled?'Tap to enable':
      starting?(remaining?'Stop · '+remaining+' s':'Tap to stop'):heldBoot?'Tap to retry':
      !state?'No link':state.issue?'Check head':state.blocked?'Waiting':'Ready';
    if(power.dataset.tone!==tone)power.dataset.tone=tone;
    writeLabel('power-label',label);writeLabel('power-detail',detail);
    const title=manual?'Start supervised replay':starting?'Cancel start and disable motion':
      heldBoot&&enabled&&!fault?'Retry vehicle motion':enabled?'Disable vehicle motion':'Enable vehicle motion';
    if(power.getAttribute('aria-label')!==title)power.setAttribute('aria-label',title);
    const unavailable=manual?disabled:confirming;
    if(power.disabled!==unavailable)power.disabled=unavailable;
  }
  const post=async (action,extra={})=>{
    const stop=action==='stop';
    const res=await fetch('/api/station/companion',{method:'POST',keepalive:stop,
      signal:stop?undefined:AbortSignal.timeout(650),
      headers:{Authorization:'Bearer '+paired(),'Content-Type':'application/json'},
      body:JSON.stringify({action,token:session,...extra})});
    const value=await res.json();
    if(!res.ok)throw Error(value.error||'Companion unavailable');
    return value;
  };
  function reset(){
    epoch++;prepared=null;session=null;starting=null;clearTimeout(expiry);
    confirming=false;confirm.hidden=true;
    $('behavior-panel').append(confirm);
    armButtons();
  }
  function stop(){
    const wasActive=session||prepared||state?.active||starting;
    if(session||starting)retryAt=performance.now()+5000;
    reset();
    if(wasActive)post('stop').catch(()=>say('Stop unconfirmed. Check the droid.'));
  }
  function suspend(){
    if(session||prepared||busy||starting)stop();
  }
  function usable(){
    return !document.hidden&&!blocked()&&performance.now()-updated<700;
  }
  async function run(action,extra={},notify=say){
    if(busy||!state||!usable())return;
    if(action==='mode')suspend();
    const id=epoch;busy=true;
    if(action==='prepare'){confirming=true;armButtons();}
    try{
      const value=await post(action,extra);
      if(id!==epoch||!usable()){
        if(action==='start'||action==='prepare'){reset();post('stop').catch(()=>{});}
        return;
      }
      if(action==='prepare'){
        prepared=value.token;
        confirm.hidden=false;
        expiry=setTimeout(suspend,6000);
      }else if(action==='start'){
        clearTimeout(expiry);prepared=null;session=value.token;started=performance.now();heldBoot=null;
        confirming=false;confirm.hidden=true;
        $('behavior-panel').append(confirm);
      }else if(action==='mode')notify(labels[value.mode]+' mode.');
      else if(action==='view')notify('Requested '+value.view+' view.');
      else if(action!=='call')notify(action==='sleep'?'Resting.':action==='survey'?(state.active?'Looking around.':'Screen preview only.'):'I am awake.');
    }catch(error){
      if(action==='start'||action==='prepare'){reset();post('stop').catch(()=>{});}
      notify(error.message);
    }finally{busy=false;armButtons();}
  }
  setInterval(async()=>{
    if(!session||keeping)return;
    if(!usable())return stop();
    const id=epoch;keeping=true;
    try{await post('keep');}catch{if(id===epoch)stop();}
    finally{keeping=false;}
  },200);
  function tabs(){
    $('behavior-panel').hidden=!state||details;
    $('head-diagnostics').hidden=!!state&&!details;
    $('behavior-tab').hidden=!state;
    writeLabel('behavior-tab',details?'BEHAVIOR':'MOTOR DATA');
  }
  $('behavior-tab').onclick=()=>{suspendConfirm();details=!details;tabs();};
  function suspendConfirm(){if(confirming)suspend();}
  for(const b of document.querySelectorAll('[data-behavior]'))b.onclick=()=>run('mode',{mode:b.dataset.behavior});
  function manualStart(e,bridge){
    if(!e.isTrusted||busy||confirming||starting||session||state?.active||!state?.available||
       state.blocked||state.issue||alerted||!usable())return;
    $(bridge?'bridge-info':'behavior-panel').append(confirm);
    run('prepare');
  }
  $('behavior-arm').onclick=e=>manualStart(e,false);
  function disableMotion(){
    stop();heldBoot=null;wanted=null;tapUntil=0;setEnabled(false);
  }
  power.onclick=e=>{
    if(!e.isTrusted)return;
    if(replay())return manualStart(e,true);
    if(state?.active||session||starting)return disableMotion();
    if(heldBoot&&enabled&&!alerted){heldBoot=null;fails=0;retryAt=0;armButtons();return;}
    if(enabled)disableMotion();else setEnabled(true);
  };
  // The station independently verifies controller boot, calibration, camera and
  // driver health before and throughout this lease, and real adapter replies
  // when the car is linked. Only a fresh station report can start it.
  // With no car link the head still starts by itself: a fresh boot homes.
  function autoTick(r,rtt){
    const c=r.status.controller,now=performance.now();
    if(c?.boot&&c.boot!==lastBoot){fails=0;retryAt=0;}
    // The droid restarting its own controller after a fault is not a fresh boot.
    if(!enabled&&c?.boot&&state.recovery?.from?.includes(offBoot)){lastBoot=c.boot;setEnabled(false);}
    if(!enabled&&c?.boot&&c.boot!==offBoot)setEnabled(true);
    if(heldBoot&&(c?.boot&&c.boot!==heldBoot||r.car?.link==='car_asleep'))heldBoot=null;
    lastBoot=c?.boot??lastBoot;
    // Sentry may look around by itself only while the droid knows motion is on.
    if(typeof state.motion_on==='boolean'&&c?.boot&&state.motion_on!==enabled&&now>=tellAt){
      tellAt=now+3000;post('motion',{enabled}).catch(()=>{});
    }
    const vehicle=r.car?.fitted===true&&r.car.link==='ok'&&state.mode==='driving'&&!state.standalone;
    const tapped=now<tapUntil;
    const eligible=enabled&&!heldBoot&&now>=retryAt&&(tapped||vehicleStart())&&usable()&&!alerted&&!confirming&&!session&&
      !replay()&&state.available&&!state.active&&!state.issue&&!state.blocked&&state.mode!=='sentry'&&
      (vehicle?state.vehicle_ready===true&&!r.car.paused&&!r.car.busy:true)&&!r.car?.simulated&&
      r.simulation===false&&r.status.read_only===true&&
      !r.sentry&&!r.mode?.alert&&c?.boot&&c.sensors_valid&&c.hall_ready&&!c.reference_warning&&
      Number.isFinite(c.age_ms)&&c.age_ms>=0&&c.age_ms+rtt<=350&&rtt>=0&&rtt<=300&&
      Number.isFinite(r.camera?.frame_age_ms)&&r.camera.frame_age_ms>=0&&
      r.camera.frame_age_ms+rtt<=750&&r.status.camera.status==='observing';
    if(starting&&(!eligible||starting.boot!==c?.boot||starting.vehicle!==vehicle||now-starting.since>6000)){
      // The first active report can beat the POST response.
      if(starting.sent&&state.active&&c?.boot===starting.boot&&!alerted&&usable())return;
      stop();return;
    }
    if(!eligible||busy)return;
    if(!starting){
      // A tap starts at once. The car path always waits for a new vehicle reply.
      const attempt=starting={boot:c.boot,since:now,vehicle,wait:vehicle||!tapped?3000:0};
      busy=true;
      post(vehicle?'vehicle-prepare':'prepare',vehicle?{boot:c.boot}:{}).then(v=>{
        if(starting!==attempt)return;
        if(!v.token||!usable())return stop();
        attempt.token=v.token;attempt.at=performance.now();
      }).catch(()=>{if(starting===attempt){reset();failed();}})
        .finally(()=>{busy=false;armButtons();});
    }else if(starting.token&&!starting.sent&&now-starting.at>=starting.wait){
      const attempt=starting;
      busy=true;attempt.sent=true;
      post(vehicle?'vehicle-start':'start',vehicle?{token:attempt.token,boot:attempt.boot}:{token:attempt.token,clear:true}).then(v=>{
        if(starting!==attempt||!v.token||!enabled||!usable()||alerted){
          if(starting===attempt)stop();
          else post('stop').catch(()=>{});
          return;
        }
        starting=null;session=v.token;started=performance.now();tapUntil=0;
        hideStop(false);
      }).catch(()=>{if(starting===attempt){reset();failed();post('stop').catch(()=>{});}})
        .finally(()=>{busy=false;armButtons();});
    }
  }
  $('behavior-start').onclick=e=>{
    if(e.isTrusted&&prepared&&confirming&&!confirm.hidden&&!alerted&&state?.available&&
       !state.active&&!state.blocked&&!state.issue)run('start',{token:prepared,clear:true});
  };
  $('behavior-cancel').onclick=stop;$('behavior-stop').onclick=disableMotion;
  $('behavior-sleep').onclick=()=>run(state?.state==='asleep'?'wake':'sleep');
  $('behavior-survey').onclick=()=>run('survey');
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend();});
  window.addEventListener('pagehide',suspend);
  function phrase(text){
    if(!state)return false;
    if((text==='stop'||text==='halt'||text==='stop moving')&&(session||prepared||starting||state.active)){
      disableMotion();reply('Stop requested.');return true;
    }
    if(blocked())return false;
    const mode=Object.keys(labels).find(m=>text===m+' mode');
    const view=/^look (left|right|ahead|forward|front|back|behind)$/.exec(text)?.[1];
    const named=['back','behind'].includes(view)?'rear':['ahead','forward'].includes(view)?'front':view;
    const relative=/^turn (left|right) (thirty|forty five|ninety)$/.exec(text);
    if(view)look(named,reply);
    else if(session&&(text==='check the door'||text==='door check'))run('view',{view:'door'},reply);
    else if(session&&(relative||text==='turn around')){
      const delta=relative?{thirty:30,'forty five':45,ninety:90}[relative[2]]*(relative[1]==='left'?-1:1):180;
      if(!controller?.reference_valid||!Number.isFinite(controller.yaw_deg))reply('Waiting for home.');
      else run('view',{bearing:(Math.round(controller.yaw_deg)+delta+360)%360},reply);
    }
    else if(mode)run('mode',{mode},reply);
    else if(text==='behavior status')reply(labels[state.mode]+'. '+states[state.state]+'. '+(state.issue|| (state.active?'Motion enabled.':'Motion off.')));
    else if(text==='stop moving')reply('Motion is off.');
    else if(Object.hasOwn(commands,text))run(commands[text],{},reply);
    else return false;
    return true;
  }
  function call(){
    if(state&&!blocked()&&['desk','parked'].includes(state.mode))run('call');
  }
  let latest=null;
  function update(r,alert=false,rtt=Infinity){
    latest=r;
    const c=r?.companion;
    if(!c||!Object.hasOwn(labels,c.mode)){
      suspend();state=controller=null;alerted=false;tabs();armButtons();$('behavior-stop').hidden=true;$('bridge-looks').hidden=true;return;
    }
    controller=r.status.controller;state=c;updated=performance.now();alerted=alert;
    if(blocked()||document.hidden||alert)suspend();
    if(session&&!c.active&&updated-started>450){
      if(updated-started>20000)fails=0;
      reset();failed();
    }
    autoTick(r,rtt);
    if(wanted&&updated>wanted.until)wanted=null;
    if(wanted&&session&&c.active&&c.state!=='referencing'&&controller.reference_valid&&controller.state==='READY'&&!busy){
      const view=wanted.view;wanted=null;
      if(view!=='front'&&view!==0)run('view',body(view));
    }
    const looks=$('bridge-looks');if(looks.hidden)looks.hidden=false;
    if(confirming&&(c.blocked||c.issue||!c.available))suspend();
    const social=['desk','parked'].includes(c.mode);
    hideStop(!c.active&&!session);armButtons();
    if(c.active||session)$('sim-tag').hidden=true;
    if(!c.active&&c.available)writeLabel('sim-tag','MOTION OFF');
    if(!$('p-head').hidden)renderHead();
    const cue=c.cue;
    if(cue&&lastCue!==cue.at+'/'+cue.id){
      lastCue=cue.at+'/'+cue.id;
      if(!alert&&usable()&&social&&r.generated_mono_ms-cue.at<1500){
        react(Math.sign(cue.deg)||1);
        if(['attention','wake'].includes(cue.kind))greet(cue.text);
      }
    }
  }
  function hideStop(hidden){
    if($('behavior-stop').hidden!==hidden)$('behavior-stop').hidden=hidden;
  }
  function renderHead(){
    const r=latest,c=state,ctl0=r?.status?.controller;
    tabs();if(!c||!r)return;
    const social=['desk','parked'].includes(c.mode),asleep=c.state==='asleep';
    for(const b of document.querySelectorAll('[data-behavior]')){
      b.setAttribute('aria-pressed',String(c.mode===b.dataset.behavior));
      b.disabled=c.mode===b.dataset.behavior||busy||blocked();
    }
    const track=c.mode==='desk'&&!c.issue&&!asleep&&c.state!=='referencing'?c.tracking:null;
    const people=track?.people??0,searching=c.active&&track?.state==='searching';
    const label=searching?'Searching':people&&c.active?(people===1?'Following':'Centering'):null;
    const detail=searching?'Looking '+track.direction:people===1?'1 person in view':
      people>1?people+' people in view':null;
    writeLabel('behavior-state',label??states[c.state]??'Waiting');
    $('behavior-summary').textContent=detail??(c.standalone&&c.mode==='desk'?'Standalone · no vehicle link':
      c.standalone&&c.mode==='driving'?'Manual views · no vehicle link':wording[c.mode]);
    writeLabel('behavior-power',c.active?'MOTION ON':'MOTION OFF');
    $('behavior-power').classList.toggle('active',c.active);
    $('behavior-reason').textContent=c.issue||c.reason||c.blocked||(c.active?
      session?'Supervised from this tablet':'Supervised from another screen':!enabled?'Motion is off':heldBoot?'Motion paused · check head before restart':starting?'Starting head':'Ready');
    const why=c.issue||c.blocked;
    writeLabel('dial-hint',c.active?(!session?'Supervised from another screen':c.state==='referencing'?'Finding home':'Tap a view or any bearing'):
      why?'Cannot move · '+why:starting?'Starting · finding home':!enabled?'Motion is off · HOME turns it on':
      heldBoot?'Paused · tap HOME to retry':ctl0?.reference_valid?'Tap a view to start':'Tap HOME to start');
    writeLabel('behavior-sleep',asleep?'WAKE UP':'SLEEP');
    $('behavior-actions').hidden=!social||c.state==='manual';
    $('behavior-sleep').disabled=busy||!!c.issue||blocked();
    $('behavior-survey').disabled=busy||!!c.issue||asleep||blocked();
    const ctl=r.status.controller;
    writeLabel('behavior-vision',r.status.camera.status==='observing'?'Live':'Waiting');
    writeLabel('behavior-home',ctl?.reference_valid&&ctl.sensors_valid&&!ctl.faults.length?'Referenced':'Unverified');
    writeLabel('behavior-temp',ctl?.temperature_valid?ctl.temperature_c.toFixed(1)+' °C':'—');
    const seen=c.events?.at(-1);
    $('behavior-event').textContent=c.mode==='sentry'?
      (seen?seen.text+' · '+Math.max(0,Math.floor((r.generated_mono_ms-seen.at)/1000))+' s ago':'No arrivals yet'):
      session&&(c.mode==='driving'||c.state==='manual')?'Try “Droid, look left” or “Droid, look behind”.':
      track&&!c.active&&c.available&&!c.blocked?'Tap HOME and I will follow people.':
      track&&session?'Following is on. Say “Droid, stop moving” to stop.':
      social?'Try “Droid, look around” or “Droid, go to sleep”.':'Use Bridge for the camera and route.';
  }
  const body=view=>typeof view==='string'?{view}:{bearing:view};
  // A named view or a bearing. With no session yet this starts one, homes, then looks.
  function look(view,notify=say){
    if(!state)return false;
    if(confirming)suspend();
    if(session&&state.active){
      if(state.state==='referencing'){wanted={view,until:performance.now()+45000};notify('Finding home first.');}
      else run('view',body(view),notify);
      return true;
    }
    if(state.active){notify('Another screen is supervising the head.');return true;}
    const why=alerted?'Check the alert first':state.issue||state.blocked;
    if(why||blocked()||!usable()){notify('I cannot move yet.'+(why?' '+why+'.':''));return true;}
    heldBoot=null;fails=0;retryAt=0;
    if(!enabled)setEnabled(true);
    wanted={view,until:performance.now()+45000};tapUntil=performance.now()+10000;
    armButtons();
    notify(controller?.reference_valid?'Starting.':'Finding home first.');
    return true;
  }
  // A local rehearsal can use only an already confirmed tablet session.
  // All actual views still pass the companion's normal checks and watchdog.
  function benchView(bearing,failed){
    if(!session||!state?.active||state.mode!=='driving'||!usable()||busy||alerted||
       !Number.isInteger(bearing)||bearing<0||bearing>=360)return false;
    const id=epoch;
    busy=true;
    post('view',{bearing}).then(value=>{
      // The deployed station returns a human-readable bearing, including the unit.
      if(id===epoch&&value.view!==bearing&&value.view!==String(bearing)&&value.view!==bearing+' degrees')failed();
    }).catch(()=>{if(id===epoch)failed();}).finally(()=>{busy=false;});
    return true;
  }
  const wakeCamera=()=>{post('wake').catch(()=>{});};
  return {wakeCamera,update,renderHead,phrase,call,suspend,suspendConfirm,look,owned:()=>!!session,
    driving:()=>run('mode',{mode:'driving'}),benchView};
}
