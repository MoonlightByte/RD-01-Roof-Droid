import {WheelDisplay} from './vehicle-assistant.mjs';
import {Driver} from './driver.mjs';
import {signed} from './look-plan.mjs';
import {deck,preferences} from './vehicle-deck.mjs';
import {diagnosticRows,intent,issueView,summary,scanMs,sections} from './vehicle-assistant.mjs';
const valid=Number.isFinite;
const num=(n,u,d=0)=>valid(n)?n.toFixed(d)+' '+u:'unavailable';
const get=(key,def)=>{try{return JSON.parse(localStorage.getItem(key))??def;}catch{return def;}};
const put=(key,val)=>{try{localStorage.setItem(key,JSON.stringify(val));return true;}catch{return false;}};
const $=id=>document.getElementById(id);
const profile='rd01.drive.v1.';
export function attachVehicle({hardware,post,react,reply,go,trips,gps,canSpeak,picture}){
  let cursor=0,tab=null,mode=null,driver=new Driver({},false),key,settings,cal;
  let state={},car={},pose={},reportAge=null,journey={},lastSave=0,clearUntil=0,departure=0;
  let viewed=0,lastReaction=0,rearSince=null,rearView=false;
  let side=null,mask='tires',fast=false,wheel=null,modal=null,station={},tick=0,notifyTimer=0;
  let step=0,automatic=false,eligibleSince=null,started=0,checked='',spoken='',lastIssue=0;
  let auto=get('rd01.autoDisplay',true)===true;
  const sessions=new Map(),panel=$('p-vehicle'),dialog=$('v-dialog'),screen=deck(panel);
  const torques=[],supply=[],dial=new WheelDisplay();
  function inform(value){
    const n=$('v-notice');n.textContent=value;n.hidden=false;clearTimeout(notifyTimer);
    notifyTimer=setTimeout(()=>n.hidden=true,3400);
  }
  function save(force=false){
    if(!driver.learn||!driver.changed||!key||!settings?.remember)return;
    if(!force&&performance.now()-lastSave<10000)return;
    if(put(key,{...driver.memory,orientation:{}}))driver.changed=false;else inform('Storage unavailable • current session only');
    lastSave=performance.now();
  }
  function load(sim){
    driver.finish('Profile changed');
    if(key&&settings?.id)sessions.set(key,driver.memory);
    save(true);mode=sim;cursor=0;
    const prefix=profile+(sim?'sim.':'car.');
    settings=get(prefix+'pilot',{id:1,paused:false});
    if(![0,1,2].includes(settings.id))settings={id:0,paused:true};
    cal=get(prefix+'optics',{hfov:66,offset:0});
    if(!(valid(cal.hfov)&&cal.hfov>=40&&cal.hfov<=110&&valid(cal.offset)&&Math.abs(cal.offset)<=45))cal={hfov:66,offset:0};
    key=prefix+settings.id;
    driver=new Driver(settings.id?sessions.get(key)??(settings.remember?get(key,{}):{}):{},!!settings.id&&!settings.paused);
    departure=0;state={};torques.length=supply.length=0;clearUntil=0;
  }
  const prefix=()=>profile+(mode?'sim.':'car.');
  function choose(next){
    save(true);
    if(!put(prefix()+'pilot',next)){inform('Profile storage unavailable');return;}
    load(mode);draw();
  }
  function remember(list,value,stamp){
    if(!valid(value)){list.length=0;return;}
    if(list.at(-1)?.stamp===stamp)return;
    list.push({stamp,value});
    if(list.length>28)list.shift();
  }
  const issue=()=>state.alerts?.[0]??'';
  const live=()=>station.online&&performance.now()-station.at<1500;
  const checks=()=>diagnosticRows({...station,online:live(),picture:picture(),frameAge:reportAge,
    gpsAge:gps(),car,state});
  const safe=()=>mode||state.parked||state.link!=='ok';
  function options(){
    return {tab,step,mask,wheel,side,fast,driver,cursor,car,state,reportAge,pose,journey,settings,cal,mode,auto,
      wheelEstimate:tab==='live'?dial.read(performance.now()):null,
      confirm:clearUntil>performance.now(),parked:state.parked,here:state.here,facing:driver.orientation(state.here),
      checks:tab==='check'?checks():null,online:live(),safe:safe(),torques:torques.map(t=>t.value),supply:supply.map(t=>t.value)};
  }
  function draw(){
    if(!tab||document.hidden)return;
    viewed=performance.now();
    cursor=Math.min(cursor,Math.max(0,driver.memory.events.length-1));
    if(modal&&clearUntil&&viewed>=clearUntil){clearUntil=0;showModal(modal);}
    if(modal&&dialog.dataset.editable!==String(safe()))dismiss();
    screen.paint(options());
  }
  function dismiss(){dialog.hidden=true;dialog.replaceChildren();modal=null;clearUntil=0;}
  function showModal(name){
    modal=name;dialog.dataset.editable=String(safe());dialog.innerHTML=preferences(options(),name==='lens');dialog.hidden=false;
    dialog.querySelector('button:not(:disabled)')?.focus();
  }
  const intro=()=>live()?'Running the system check.':'Waiting for the droid. Checking available signals.';
  function close(){
    clearTimeout(tick);automatic=false;dismiss();tab=null;$('v-notice').hidden=true;
    $('v-hardware').hidden=true;$('v-content').hidden=false;save(true);
  }
  function open(which='overview',o={}){
    if(mode===null)load(false);
    close();screen.reset();
    tab=sections.includes(which)?which:'overview';
    automatic=!!o.automatic;
    mask=o.part??'tires';wheel=null;side=o.rear?0:null;fast=!!state.style?.fast;
    cursor=0;step=0;started=performance.now();draw();
    if(tab==='check'){
      const advance=()=>{
        if(tab!=='check'||document.hidden)return;
        step=Math.min(9,Math.floor(9*(performance.now()-started)/scanMs));draw();
        if(step<9)tick=setTimeout(advance,Math.max(40,started+(step+1)*scanMs/9-performance.now()+5));
        else{
          if(canSpeak(true))reply(summary(checks(),issue()));
          if(automatic)tick=setTimeout(()=>{if(automatic)go('bridge');},4500);
        }
      };
      if(canSpeak()&&!o.byVoice)reply(intro());
      tick=setTimeout(advance,scanMs/9);
    }else if(automatic){
      tick=setTimeout(()=>{if(automatic)go('bridge');},8500);
    }
  }
  // The host must explicitly confirm a parked display context. A missing
  // reading cannot grant permission. Recheck while an automatic view is up.
  function present({bridge,busy,eligible,interrupt}){
    const now=performance.now();
    const parked=eligible&&live()&&!(journey.gpsSpeed>.7)&&!(state.speed>0)&&(!state.gear||state.parked);
    if(automatic){
      if(!parked||interrupt||document.hidden)go('bridge');
      return;
    }
    if(!parked||!auto||!bridge||busy||!canSpeak()){eligibleSince=null;return;}
    eligibleSince??=now;
    if(now-eligibleSince<2500)return;
    const today=new Date().toDateString();
    if(checked!==today&&get('rd01.check.date',null)!==today){
      checked=today;put('rd01.check.date',today);
      go('vehicle','check',{automatic:true});
      return;
    }
    const text=issue();
    if(!text){spoken='';return;}
    if(text===spoken||now-lastIssue<30000&&lastIssue)return;
    spoken=text;lastIssue=now;
    go('vehicle',issueView(text),{automatic:true,part:/open|door/i.test(text)?'doors':/brake/i.test(text)?'brakes':'tires'});
    reply(text);
  }
  function reading(id){
    const history=driver.memory.events.at(-cursor-1);
    switch(id){
      case 'check':return summary(checks(),issue());
      case 'live':return answer('steering report');
      case 'power':return answer('battery report');
      case 'service':return issue()||(mask==='tires'?answer('tire report'):mask==='doors'?
        Array.isArray(car.open)?car.open.length?'Open. '+car.open.join(', '):'All reported doors are closed.':'Door readings unavailable.':
        'Brake pressure '+num(car.circuit_bar,'bar',1)+'.');
      case 'pilot':return answer('how is my driving');
      case 'sight':return answer('can you see behind');
      case 'recap':return history?history.kind+' cue lasted '+num(history.duration,'seconds',1)+'. '+history.reason:'No completed driving cues yet.';
      case 'adapter':return car.paused?'Adapter released.':state.link==='ok'?'The vehicle link is reporting.':'Waiting for the vehicle link.';
      default:return answer('vehicle report');
    }
  }
  function handle(text,followup=false){
    if(followup&&['system check','morning report'].includes(text)){reply(reading('check'));return true;}
    const action=intent(text,tab,issue());
    if(!action)return false;
    const {id}=action;
    if(id==='bridge'){go('bridge');reply('Back on the Bridge.');return true;}
    if(id==='trips'){trips(action.trip);reply('Opening '+text.slice(5)+'.');return true;}
    if(id==='report'){reply(issue()||reading(tab));return true;}
    if(id==='service'&&issue()&&/problem|warning|show me$/.test(text)){
      action.part=/door|open/i.test(issue())?'doors':/brake/i.test(issue())?'brakes':'tires';
    }
    go('vehicle',id,{...action,byVoice:true});
    const words={overview:'Vehicle overview.',live:'Live telemetry.',power:'Power systems.',service:'Service. '+titleForService(),
      pilot:'Driver profile.',sight:'Camera coverage preview.',recap:'Driving debrief.',adapter:'Vehicle connection.',check:intro()};
    reply(/^(show me|show the (problem|warning))/.test(text)&&issue()?issue():words[id]);return true;
  }
  function titleForService(){return mask==='doors'?'Doors and locks.':mask==='brakes'?'Brake system.':'Tire pressures.';}
  panel.addEventListener('click',async e=>{
    const b=e.target.closest('[data-v]');if(!b||b.disabled||!tab||modal&&!dialog.contains(b))return;
    const id=b.dataset.v;
    if(id!=='clear')clearUntil=0;
    automatic=false;
    if(sections.includes(id)){open(id);return;}
    if(id==='bridge'||id==='health'){go(id);return;}
    if(id==='hardware'){$('v-hardware').hidden=false;$('v-content').hidden=true;hardware();return;}
    if(id==='energy'||id==='trips'){trips(id==='trips'?'summary':id);return;}
    if(['doors','tires','brakes'].includes(id)){mask=id;wheel=null;}
    else if(/^wheel[0-3]$/.test(id))wheel=Number(id.at(-1));
    else if(id==='city'||id==='road')fast=id==='road';
    else if(id.startsWith('side'))side=id==='sidenull'?null:Number(id.slice(4));
    else if(id==='older'||id==='newer')cursor=Math.max(0,cursor+(id==='older'?1:-1));
    else if(id==='preferences'||id==='lens'){showModal(id);return;}
    else if(id==='done'){dismiss();return;}
    else if(id==='auto'){
      auto=!auto;if(!put('rd01.autoDisplay',auto))inform('Preference applies to this session only.');
    }else if(!safe())return;
    else if(/^p[012]$/.test(id)){choose({...settings,id:Number(id[1]),paused:false});}
    else if(id==='learn'&&settings.id)choose({...settings,paused:!settings.paused});
    else if(id==='clear'&&settings.id){
      if(performance.now()<clearUntil){
        driver=new Driver({},false);sessions.delete(key);
        try{localStorage.removeItem(key);load(mode);inform('Driver history erased.');}catch{inform('Erase unsuccessful.');}
      }else clearUntil=performance.now()+5000;
    }else if(id==='facing'&&state.parked&&state.here&&driver.learn){
      driver.face(state.here,!driver.orientation(state.here));save(true);
    }else if(id==='depart'&&state.parked&&driver.orientation(state.here)){
      departure=performance.now()+15000;open('sight');inform('Departure preview · Five matched visits required.');return;
    }else if(id==='remember'&&driver.learn){
      const next={...settings,remember:!settings.remember};
      if(put(prefix()+'pilot',next)){
        settings=next;driver.changed=true;save(true);
        inform(next.remember?'Profile saved on this tablet.':'Saving stopped. Erase history in Driver settings.');
      }else inform('Storage unavailable.');
    }else if(id==='pause'&&!mode&&car.fitted){
      await post(car.paused?'resume':'pause');
    }else if(id==='apply'){
      const hfov=$('v-fov').valueAsNumber,offset=$('v-offset').valueAsNumber;
      if(hfov>=40&&hfov<=110&&Math.abs(offset)<=45){
        cal={hfov,offset};dismiss();
        inform(put(prefix()+'optics',cal)?'Preview updated. Physical alignment unchanged.':'Session only.');
      }else {inform('Use a width of 40–110° and an offset from −45 to +45°.');return;}
    }
    draw();if(modal)showModal(modal);
  });
  $('car-desk').onclick=()=>open('adapter');
  document.addEventListener('keydown',e=>{
    if(!tab||e.key!=='Escape')return;
    if(modal)dismiss();else if(!$('v-hardware').hidden)open('adapter');else go('bridge');
  });
  window.addEventListener('pagehide',()=>save(true));
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){save(true);offline();clearTimeout(tick);}
    else if(tab==='check')open('check');else draw();
  });
  function offline(){
    dial.reset();driver.reset();save(true);state={};car={};pose={};journey={};reportAge=null;station={};torques.length=supply.length=0;rearSince=null;rearView=false;departure=0;eligibleSince=null;draw();
    if(automatic)go('bridge');
  }
  function update(r,context,rtt,override){
    const sim=r.simulation===true&&r.car?.simulated===true;
    if(mode!==sim){dial.reset();load(sim);dismiss();spoken='';}
    const c=r.status.controller,now=r.generated_mono_ms;
    const ok=r.car?.link==='ok'&&valid(rtt)&&rtt>=0&&rtt<=1000;
    car=ok?{...r.car,age_ms:valid(r.car.age_ms)?r.car.age_ms+rtt:null,
      age:Object.fromEntries(Object.entries(r.car.age??{}).map(([k,n])=>[k,valid(n)&&n>=0?n+rtt:null]))}:
      {link:r.car?.link==='ok'?'stale':r.car?.link,paused:r.car?.paused,fitted:r.car?.fitted};
    car.dongle=r.car?.dongle;
    if(!sim&&car.simulated===true){offline();return;}
    if(!sim)for(const [field,k,limit] of [
      ['open','doors',20000],['locked','doors',20000],['pad_contacts','pads',90000],
      ['reverse','reverse',1500],['torque_nm','torque',1500],['indicator','stalk',1500],['range_km','range',90000],
      ['pilot_active','charger',90000],['converter_v','supply',45000],['cell_spread_mv','cells',90000],
      ['air_c','air',90000],['battery_c','pack',90000],['circuit_bar','pressure',3000]]){
      if(!valid(car.age?.[k])||car.age[k]>limit)delete car[field];
    }
    const ready=c?.state==='READY'&&!c.faults?.length;
    pose={heading:valid(c?.yaw_deg)?signed(c.yaw_deg+cal.offset):null,rate:ready?0:null,
      referenced:c?.reference_valid===true,valid:ready&&c.sensors_valid===true&&c.reference_valid===true&&
      valid(c.age_ms)&&c.age_ms>=0&&c.age_ms+rtt<=350&&valid(c.yaw_deg),age:(c?.age_ms+rtt)/1000};
    const frame=r.camera?.frame_age_ms;
    reportAge=valid(frame)&&frame>=0&&r.status.camera?.status==='observing'?frame+rtt:null;
    if(pose.valid&&Math.abs(signed(pose.heading-180))<=cal.hfov/2-5){
      if(rearSince===null||rearSince>now)rearSince=now;
    }else rearSince=null;
    rearView=rearSince!==null&&valid(reportAge)&&reportAge<=500&&now-reportAge>rearSince;
    station={online:valid(rtt)&&rtt>=0&&rtt<=1000,latency:rtt,controller:c,at:performance.now()};
    if(!ok||car.gear!=='P')departure=0;
    journey=context??{};
    state=driver.observe(car,now,Date.now(),{...journey,pose,frameAge:reportAge,departure:performance.now()<departure,
      override:override||!valid(reportAge)||reportAge>500||document.hidden,fault:!!c?.faults?.length},cal);
    // Reject retained channel data whenever the decoder resets on a time jump.
    if(state.link!=='ok')car={link:state.link,paused:car.paused,fitted:car.fitted,dongle:car.dongle};
    state.wheels=!!driver.health?.positions;
    dial.record(car,state,performance.now());
    remember(torques,state.torque,car.sample_ms?.torque??now);
    remember(supply,state.volts,car.sample_ms?.volts??now);
    const rct=state.reaction,dir=rct?.direction??'',a=$('aft');
    if(a.dataset.reaction!==dir)a.dataset.reaction=dir;
    if(rct&&rct.until!==lastReaction){lastReaction=rct.until;react(dir==='left'?-1:1);}
    save();
    if(tab&&performance.now()-viewed>=240)draw();
  }
  function answer(q){
    const s=state,t=s.style;
    switch(q){
      case 'vehicle report':return s.gear?'Gear '+s.gear+'. Speed '+num(s.speed,'kilometers per hour')+'. '+(s.alerts[0]??''):'No fresh gear reading.';
      case 'battery report':return 'Drive battery '+num(s.charge,'percent',1)+'. Adapter supply '+num(s.volts,'volts',1)+'.';
      case 'tire report':return !s.wheels?'I need verified tire positions and pressures. Check the car display.':s.alerts?.find(v=>/pressure|tire/i.test(v))||'I have all four tires. No verified pressure trend to report.';
      case 'how is my driving':return t?.n>=12?'Usual steering effort in this speed band is '+num(t.typical,'newton meters',2)+'. '+(t.leads?'Typical signal lead is '+num(t.lead,'seconds',1)+'.':'Still learning your signal timing.'):'I need more matched steering samples.';
      case 'can you see behind':return rearView?'Camera aimed rearward. Image age '+num(reportAge,'milliseconds')+'. I cannot confirm clearance.':'Rear view unconfirmed.';
      case 'what changed':return s.parked?driver.changeReport():null;
      case 'how much charge to get home':return s.home?'Estimated arrival at home between '+s.home.low+' and '+s.home.high+' percent.':
        valid(s.charge)?'No comparable home estimate. Last charge '+num(s.charge,'percent',1)+', '+num(s.chargeAge/1000,'seconds')+' ago.':'Home estimate and charge unavailable.';
      case 'parking summary':{
        const t=driver.summary;
        if(!t||!s.parked)return 'No completed trip this session.';
        return 'Charge used '+num(t.used,'percent',1)+'. Lowest adapter reading '+num(t.low,'volts',1)+'. '+(s.alerts[0]??'Tire checks unconfirmed.');
      }
      case 'what changed on this trip':return s.alerts?.[0]??(driver.trip?'I counted '+driver.trip.peaks+' combined steering changes.':'No active trip data.');
      case 'arrival charge':return s.route?'Estimated arrival between '+s.route.low+' and '+s.route.high+' percent.':'I need three comparable trips on separate days and a starting charge.';
      case 'steering report':return 'Angle '+num(s.angle,'degrees')+'. Steering effort '+num(s.torque,'newton meters',2)+'.';
      default:return null;
    }
  }
  return {update,offline,open,close,handle,answer,issue,present,
    preparing:()=>mode&&state.decision?.action==='PREPOSITION',
    preview:()=>mode&&valid(state.decision?.target)?Math.round((state.decision.target-cal.offset+360)%360):null};
}
