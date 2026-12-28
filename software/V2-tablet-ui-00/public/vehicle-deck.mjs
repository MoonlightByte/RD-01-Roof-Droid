// Only the selected page produces markup. Telemetry patches named regions,
// leaving the scan animation, touch targets and editable controls mounted.
import {escapeText as e,gradients,platform,overviewArt,speedDial,batteryGraphic,inspection,driverGraph,radar,timeline,adapterArt,spark} from './vehicle-art.mjs';
import {coverage,signed} from './look-plan.mjs';
import {corners} from './service-model.mjs';
import {summary} from './vehicle-assistant.mjs';

const valid=Number.isFinite;
const fmt=(n,u='',p=0)=>valid(n)?n.toFixed(p)+u:'—';
const seconds=t=>fmt(t,' s',1);
const temp=c=>valid(c)?fmt(32+1.8*c,'°F'):'—';
const gpsAge=t=>valid(t)?seconds(t/1000):'—';
const chip=(msg,tone='')=>`<span class="v-chip ${tone}">${e(msg)}</span>`;
const label=(name,tag='')=>`<div class="v-label">${e(name)}<i></i>${tag}</div>`;
const headline=name=>`<h2>${e(name)}</h2>`;
const metric=(n,suffix,cls='')=>`<div class="v-metric ${cls}">${e(n)}<small>${e(suffix)}</small></div>`;
const note=s=>`<p>${e(s)}</p>`;
const warning=(s,warn=true)=>`<p class="v-note ${warn?'v-amber':''}">${e(s)}</p>`;
const rows=list=>`<div class="v-rows">${list.map(([k,v,c=''])=>`<div><span>${e(k)}</span><b class="${c}">${e(v)}</b></div>`).join('')}</div>`;
const foot=list=>`<div class="v-foot">${list.map(([k,v])=>`<div>${e(k)}<b>${e(v)}</b></div>`).join('')}</div>`;
const button=(id,title,cls='',disabled=false)=>`<button data-v="${id}" class="${cls}" ${disabled?'disabled':''}>${e(title)}</button>`;
const btn=(id,title,disabled)=>button(id,title,'v-main',disabled);
const pick=(id,title,selected,disabled)=>button(id,title,selected?'v-selected':'',disabled);
const group=(...buttons)=>`<div class="v-buttons">${buttons.join('')}</div>`;
const slot=(id,cls='')=>`<div class="${cls}" data-slot="${id}"></div>`;
const leftHeader=slot('head','v-over');
const graphic=slot('graphic','v-art');
const bottom=slot('bottom','v-base');
const carImage=`<div class="v-platform">${platform}</div><img class="v-photo" src="/vehicle.webp" alt="BMW i3">`;
const lamp=v=>v==null?'—':v?'Active':'Inactive';
const miles=km=>valid(km)?fmt(km/1.609344,' mi'):'—';
const bodyLock=car=>car.locked==null?'—':car.locked?'Locked':'Unlocked';
const open=(car,key)=>Array.isArray(car.open)?car.open.includes(key)?'Open':'Closed':'—';
const fields=['driver door','passenger door','rear driver door','rear passenger door'];
const cab=car=>Array.isArray(car.open)?fields.some(f=>car.open.includes(f))?'Open':'Closed':'—';
const title=s=>s?String(s)[0].toUpperCase()+String(s).slice(1):'—';
const wheelNames=['Front left','Front right','Rear left','Rear right'];
// Cache only the last numeric drawing. Text, ages and warnings remain live.
function drawing(render){
  let last=null,markup='';
  return (...args)=>{
    if(!last||args.some((arg,i)=>arg!==last[i])){markup=render(...args);last=args;}
    return markup;
  };
}
const pack=drawing(batteryGraphic),dial=drawing(speedDial),field=drawing(radar);
const source=({online,mode,car,state})=>!online?'Offline':mode?'Simulation':car.paused?'Released':state.link!=='ok'?'No OBD':car.values_assumed===false?'Read only':'Provisional';
const badge=x=>chip(source(x),x.state.link==='ok'?'':'v-amber');
const flow=(a,b)=>`<section class="v-panel v-instrument">${a}</section><section class="v-panel v-side">${b}</section>`;
const split=(a=leftHeader+graphic+bottom)=>flow(a,slot('info','v-info')+slot('actions'));
const base=x=>x.state.alerts?.[0]||(!x.online?'Waiting for RD01.':x.car.paused?'Adapter released. Resume to see current data.':x.state.link!=='ok'?'Vehicle data unavailable. Check the OBD connection.':null);
function overview(x){
 const {state:s,car:c,journey:j}=x;
 const depleted=!valid(s.charge);
 return {
  head:'<div class="v-model">BMW i3 <small>2018</small></div>'+badge(x),
  graphic:overviewArt(open(c,'bonnet'),cab(c),s.wheels?'Mapped':'No data',lamp(c.pilot_active)),
  bottom:foot([['Gear',s.gear??'—'],['Speed',valid(s.speed)?fmt(s.speed/1.609344,' mph'):'—'],['Outside',temp(c.air_c)],[j.gpsPhone?'Phone GPS':'GPS age',gpsAge(j.gpsAge)]]),
  info:label('Drive battery',chip('Read only'))+`<div class="v-range">${metric(fmt(s.charge,'',1),depleted?'':'%','v-good')}<span>Est. range<b>${miles(c.range_km)}</b></span></div>
  <div class="v-pack">${Array.from({length:30},(_,i)=>'<i class="'+(i<Math.round(s.charge*.3)?'v-filled':'')+'"></i>').join('')}</div>`+
  rows([['Adapter supply',fmt(s.volts,' V',1)],['Pack temperature',temp(c.battery_c)],['Tire pressures',s.wheels?'Mapped':'Unavailable',s.wheels?'':'v-amber']])+
  warning(base(x)??(s.wheels?'Four wheel positions verified.':'Waiting for verified wheel positions.'),!!base(x)||!s.wheels),
  actions:group(btn('service','View service'),button('power','Power'))
 };
}
function live(x){
 const {state:s,car:c}=x;
 return {
  head:label('Road speed',badge(x)),graphic:dial(s.speed,s.gear,s.angle,c.indicator,x.wheelEstimate),
  bottom:foot([['Outside air',temp(c.air_c)],['Rotation',fmt(s.rate,'°/s')],['Brake circuit',fmt(c.circuit_bar,' bar',1)]]),
  info:label('Steering input',chip(title(c.indicator)))+metric(fmt(s.torque,'',2),'Nm')+
   '<div class="v-spark">'+spark(x.torques,'TORQUE')+'</div>'+
   rows([['Gear age',fmt(c.age?.gear??c.age_ms,' ms')],['Steering age',fmt(c.age?.angle,' ms')],['Camera age',fmt(x.reportAge,' ms')]])+
   note(base(x)??(s.expect?'Watching for a '+s.expect+' steering change.':'The stalk reports driver input. Lamp status is unconfirmed.')),
  actions:group(button('pilot','Driver profile'),btn('sight','Sightline'))
 };
}
function power(x){
 const {state:s,car:c,driver}=x;
 const last=driver.trip??driver.memory.trips.at(-1)??driver.summary;
 return {
  head:label('High-voltage battery',chip('Pack schematic')),graphic:pack(s.charge,temp(c.battery_c)),
  bottom:foot([['Est. range',miles(c.range_km)],['Cell spread',fmt(c.cell_spread_mv,' mV')],['Charge pilot',lamp(c.pilot_active)]]),
  info:label('12 V system',chip('At adapter'))+metric(fmt(s.volts,'',1),'V')+'<div class="v-spark">'+spark(x.supply,'VOLTS')+'</div>'+
   rows([['DC converter',fmt(c.converter_v,' V',2)],['Trip minimum',fmt(last?.low,' V',1)],['Trip maximum',fmt(last?.high,' V',1)]])+
   note(base(x)??'Supply voltage is measured at the adapter. Auxiliary battery capacity is unknown.'),
  actions:group(button('energy','Efficiency'),btn('trips','Trip summary'))
 };
}
function service(x){
 const {car:c,state:s,mask,driver}=x;
 const pos=driver.health?.positions;
 const alert=corners.findIndex(k=>s.alerts?.some(msg=>msg.startsWith(k+' ')));
 const wheel=i=>pos?.find(t=>t.corner===corners[i]);
 const tires=mask==='tires',doors=mask==='doors',mapped=!!pos;
 const values=fields.map((f,i)=>doors?open(c,f):tires?wheel(i)?fmt(wheel(i).bar*14.50377,' psi',1):'— psi':'—');
 const wheelIndex=x.wheel??Math.max(0,alert);
 const sensor=wheel(wheelIndex);
 const series=(driver.memory.tires[corners[wheelIndex]]??[]).filter(t=>sensor&&t.sensor===sensor.sensor&&t.cold&&t.positionVerified&&valid(t.psi)).slice(-12);
 const delta=series.length>=2?series.at(-1).psi-series[0].psi:null;
 const tireInfo=mapped?label('Tire pressure',chip('Mapped','v-good'))+
    group(...corners.map((corner,i)=>pick('wheel'+i,corner,wheelIndex===i)))+
    headline(wheelNames[wheelIndex]+' · '+values[wheelIndex])+
    '<div class="v-spark">'+spark(series.map(t=>t.psi),'COLD PSI')+'</div>'+
    rows([['Cold samples',series.length],['Change',fmt(delta,' psi',1)],['Temperature',temp(sensor?.c)]])+
    note(s.alerts?.[0]??'Compare cold readings with the vehicle placard.'):
    label('Tire pressure')+headline('Waiting for wheel data')+note('RD01 needs verified sensor positions to match each pressure to a wheel.')+
    rows([['Mapped wheels','Unverified','v-amber'],['Cold baseline','Pending'],['Pressure trend','Unavailable']])+warning('Check pressures on the car display.');
 const details=doors?label('Entry points')+headline(cab(c)==='—'?'Waiting for door data':'Doors · '+cab(c))+
     rows([['Hood',open(c,'bonnet')],['Rear hatch',open(c,'boot')],['Body lock',bodyLock(c)]])+note(base(x)??'Body sensors update separately from the central lock.'):
     label('Brake system')+headline('Brake circuit')+metric(fmt(c.circuit_bar,'',1),'bar')+
     rows([['Pad contact A',c.pad_contacts?.[0]??'—'],['Pad contact B',c.pad_contacts?.[1]??'—'],['Pad thickness','Unavailable']])+
     warning(base(x)??'Contact signals do not measure individual pad wear.');
 return {
  head:label('Vehicle inspection',chip(tires?(mapped?'Mapped':'Data unavailable'):doors?bodyLock(c):'Axles unverified')),
  graphic:inspection(mask,values,alert),
  bottom:group(pick('tires','Tires',tires),pick('doors','Doors',doors),pick('brakes','Brakes',!tires&&!doors)),
  info:tires?tireInfo:details,actions:group(button('adapter','OBD link'),btn('check','Run checks'))
 };
}
function pilot(x){
 const {driver,settings:p,fast}=x;
 const t=driver.style(fast?55:0),safe=x.safe;
 return {
  head:label('Steering history',chip('Per sample')),
  graphic:driverGraph(driver.memory.style.filter(r=>r.fast===fast)),
  bottom:group(pick('city','Below 34.2 mph',!fast),pick('road','34.2 mph and up',fast)),
  info:label('Driver profile',chip(driver.learn?'Learning':'Paused',driver.learn?'v-good':'v-amber'))+
   group(...[1,2,0].map(id=>pick('p'+id,id?'Pilot '+id:'Guest',p.id===id,!safe)))+
   headline(!p.id?'Guest mode':t.n>=12?'Your steering pattern':'Building a baseline')+
   note(t.leads?'Typical delay from signal to 10° of steering is '+seconds(t.lead)+'.':'Waiting for matched turn signals and steering changes.')+
   rows([['Steering samples',t.n],['Usual effort',fmt(t.typical,' Nm',2)],['Usual rate',fmt(t.rate,'°/s',1)],['Effort followed by turn',t.attempts?t.hits+' / '+t.attempts:'—']]),
  actions:group(button('learn',driver.learn?'Pause learning':'Resume learning','',!p.id||!safe),btn('preferences','Driver settings'))
 };
}
function sight(x){
 const {state:s,pose,cal,side}=x,d=s.decision??{},manual=side!==null;
 const bearing=manual?(side===0?180:side*45):d.bearing;
 const desired=manual?(side===0?180:side*Math.max(0,45-cal.hfov/2+5)):d.target;
 const view=manual&&pose.valid?coverage({heading:pose.heading,target:desired,bearing,hfov:cal.hfov}):manual?{}:d.view??{};
 const shown=valid(desired)&&pose.valid;
 const detail=manual?'Geometry preview only. No head command is sent.':title(d.why||'Waiting for a driving cue.');
 return {
  head:label('Preview only',chip(cal.hfov+'° lens')),
  graphic:field(pose.valid?pose.heading:null,shown?desired:null,bearing,cal.hfov),
  bottom:group(...[[-1,'Left'],[0,'Reverse'],[1,'Right'],[null,'Live']].map(([n,k])=>pick('side'+n,k,side===n))),
  info:label('Predicted camera view')+(shown?metric(fmt(Math.abs(desired),'°'),Math.abs(desired)===180?'rear':desired<0?'left':desired>0?'right':'front','v-amber'):headline('Hold'))+
   note(!pose.valid?'Waiting for a fresh, referenced heading.':detail)+
   rows([['Current heading',pose.valid?fmt(pose.heading,'°'):'Unverified','v-ice'],['First edge view',seconds(view.edge)],['Inside by 5°',seconds(view.inside)],['Head settled',seconds(view.settled)],['Image age',fmt(x.reportAge,' ms')]])+
   '<div class="v-legend"><span>Current view</span><span>Proposed view</span></div>',
  actions:group(button('lens','Lens setup'),btn('recap','Debrief'))
 };
}
function recap(x){
 const m=x.driver.memory,n=m.events.length,ev=m.events.at(-x.cursor-1),last=x.driver.summary??m.trips.at(-1);
 return {head:label('Driving event',chip(ev?(n-x.cursor)+' / '+n:'No events')),
   graphic:timeline(ev),bottom:group(button('older','‹ Older','',x.cursor+1>=n),button('newer','Newer ›','',!x.cursor)),
   info:label('Camera timing')+headline(ev?title(ev.kind):'No completed cues')+
    note(ev?[ev.why,ev.reason].filter(Boolean).join(' · '):'When a driving cue ends, compare its duration with the time the camera needed.')+
    rows([['Proposed angle',fmt(ev?.target,'°')],['Observed view',valid(ev?.observed)?seconds(ev.observed):'Unconfirmed','v-amber'],['Trips',m.trips.length],['Trip charge used',fmt(last?.used,'%',1)],['Lowest supply',fmt(last?.low,' V',1)]]),
   actions:group(button('remember',x.settings.remember?'Stop saving':'Keep history','',!x.safe||!x.driver.learn),btn('trips','Review trip'))};
}
function adapter(x){
 const {car:c,state:s}=x;
 return {head:label('Vehicle data path',badge(x)),graphic:adapterArt(s.link==='ok',x.online),
   bottom:warning(c.paused?'Adapter released. The phone recorder can use it.':'Release the adapter before recording with the phone.',false),
   info:label('OBD adapter')+headline(c.dongle?.name||'Vehicle connection')+
    rows([['Connection',c.paused?'Released':s.link==='ok'?'Connected':title(s.link?.replaceAll('_',' '))],['Gear sample age',fmt(c.age?.gear??c.age_ms,' ms')],['Steering sample age',fmt(c.age?.angle,' ms')],['Reverse switch',c.reverse==null?'—':c.reverse?'Active':'Inactive'],['Drive battery age',gpsAge(s.chargeAge)]])+note('Open adapter setup for pairing, link tests and watch history.'),
   actions:group(button('hardware','Adapter setup'),btn('pause',c.paused?'Resume adapter':'Release adapter',!x.safe||!c.fitted||x.mode))};
}

function startup(x){
 const done=x.step>=x.checks.length;
 const ready=x.checks.slice(0,x.step).filter(r=>r.status==='ready').length;
 return {
   head:label('RD01  /  Preflight',chip(done?'Scan complete':'Scanning','v-amber')),
   progress:`<strong>${done?'Check complete':e(x.checks[x.step].name)}</strong><b>${x.step} / 9</b>`,
   info:x.checks.map(({name,value,status},i)=>`<div class="v-result ${i<x.step?status:i===x.step?'scanning':''}"><i></i><span>${e(name)}</span><b>${e(i<x.step?value:i===x.step?'Checking…':'—')}</b></div>`).join(''),
   bottom:warning(done?summary(x.checks,x.state.alerts?.[0]):'Checking signals · '+ready+' reporting',done&&ready!==9),
   actions:group(button('bridge',done?'Bridge':'Skip'),done?button('check','Replay'):'',x.checks[1].status==='fault'?btn('health','Health'):btn('overview','Vehicle'))
 };
}
function disconnected(x){
 return {head:label('BMW i3',chip('Adapter paused','v-amber')),
   bottom:foot([['Gear','—'],['Speed','—'],['Charge','—'],['Supply','—']]),
   info:label('No vehicle data')+headline('Adapter released')+note('Readings are hidden until the adapter reconnects. Camera, navigation and voice remain available.'),
   actions:group(button('adapter','OBD settings'),btn('pause','Resume adapter',!x.safe||!x.car.fitted||x.mode))};
}
const pages={overview,live,power,service,pilot,sight,recap,adapter,check:startup,disconnected};
function layout(key){
 if(key==='check')return flow(leftHeader+carImage+`
   <div class="v-scan"></div><div class="v-progress">${slot('progress')}<div class="v-line"><i></i></div></div>`+bottom,
   '<div class="v-persona"><i></i><div>RD01<b>System check</b></div></div>'+slot('info','v-info')+slot('actions'));
 if(key==='overview'||key==='disconnected')return split(carImage+leftHeader+graphic+bottom);
 return split();
}
export function deck(panel){
 const target=panel.querySelector('#v-content'),obd=panel.querySelector('#v-obd');
 const tabs=[...panel.querySelectorAll('#v-tabs button')];
 let last='',nodes={},values={};
 panel.insertAdjacentHTML('afterbegin','<svg class="v-defs" width="0" height="0" aria-hidden="true">'+gradients+'</svg>');
 return {
   reset(){last='';},
   paint(x){
     const key=x.car.paused&&['overview','live','power','service','sight'].includes(x.tab)?'disconnected':x.tab;
     if(key!==last){
       target.dataset.screen=key;
       target.innerHTML=layout(key);
       nodes=Object.fromEntries([...target.querySelectorAll('[data-slot]')].map(n=>[n.dataset.slot,n]));
       values={};last=key;
     }
     for(const b of tabs){
       const on=String(b.dataset.v===x.tab);
       if(b.getAttribute('aria-pressed')!==on)b.setAttribute('aria-pressed',on);
     }
     const text='OBD · '+(x.car.paused?'Paused':x.state.link==='ok'?fmt(x.car.age?.gear??x.car.age_ms,' ms'):'Offline');
     if(obd.textContent!==text)obd.textContent=text;
     const parts=pages[key](x);
     for(const [k,html] of Object.entries(parts)){
       if(values[k]===html)continue;
       nodes[k].innerHTML=html;
       values[k]=html;
     }
     if(key==='check'){
       if(target.dataset.step!==String(x.step))target.dataset.step=String(x.step);
       target.classList.toggle('v-done',x.step===9);
       target.querySelector('.v-line i').style.transform='scaleX('+x.step/9+')';
     }
   }
 };
}
export function preferences({settings,cal,safe,facing,here,parked,confirm,auto,fast,driver},lens){
 const optical=`<div class="v-buttons"><label>Width ° <input id="v-fov" type="number" min="40" max="110" value="${cal.hfov}"></label><label>Offset ° <input id="v-offset" type="number" min="-45" max="45" step=".5" value="${cal.offset}"></label></div>`;
 const learning=driver.learn,t=driver.style(fast?55:0);
 const content=lens?headline('Lens setup')+note('Preview the installed crop. Changes affect the model only. The physical head calibration stays unchanged.')+
   optical+group(button('done','Cancel'),btn('apply','Apply preview',!safe)):
   headline(settings.id?'Pilot '+settings.id:'Guest')+
   note('Effort cue '+fmt(t.torqueGate,' Nm',1)+' · Steering cue '+fmt(t.rateGate,'°/s',1)+' · '+(settings.id&&settings.remember?'Local history enabled':'Session only'))+
   group(button('facing',facing?'Nose in ✓':'Mark nose in','',!parked||!here||!learning),button('depart','Leaving soon','',!parked||!facing))+
   group(button('remember',settings.remember?'Stop saving':'Keep history','',!safe||!learning),button('clear',confirm?'Confirm erase':'Erase history','',!safe||!settings.id))+
   note('Allow RD01 to show the daily check and new service alerts automatically while parked.')+
   group(pick('auto',auto?'Auto display on':'Auto display off',auto),btn('done','Done'));
 return '<div class="v-panel v-options">'+label(lens?'Sightline':'Driver settings',chip(safe?'Preferences':'Read only'))+content+'</div>';
}
