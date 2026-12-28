import {starMap} from './star-map.mjs';
// Companion surfaces. Read-only station reports in, local UI and trip history out.
// This module never opens a network connection or requests head movement.
import {choices,districts,labels,freshGPS,locate,vehicle,zone,distance,profile,consumption,
  load,Recorder,clearMap,detectColour,commute,routine} from './journey.mjs';
const $=id=>document.getElementById(id);
const text=(id,value)=>{const s=String(value);if($(id).textContent!==s)$(id).textContent=s;};
const click=(id,fn)=>$(id).addEventListener('click',fn);
const finite=Number.isFinite;
const num=(v,n=1)=>finite(v)?v.toFixed(n):'—';
const pct=v=>!finite(v)?'—':v<0?'Shortfall':Math.round(v)+'%';
const title=t=>t?[labels[t.from]||'Start',labels[t.to]||'Arrival'].join(' → '):'Your first trip';
const parse=(s,alt={})=>{try{return JSON.parse(s)||alt;}catch{return alt;}};
const map=new Image();
const questions=[
  ['A day on Venus lasts longer than its year.',true],
  ['Sound travels through a vacuum.',false],
  ['The Moon has a permanent far side facing away from Earth.',true],
  ['A light-year measures time.',false],
  ['Earth has a larger diameter than Mars.',true],
  ['Venus has two moons.',false],
  ['Our Sun is a star.',true],
  ['Mercury is the hottest planet in our solar system.',false]
];
function chart(canvas,log,fix,goal,path,station){
  const c=canvas.getContext('2d'),atlas=canvas.id==='coverage-chart';
  const xy=p=>[p.x/45,p.y/22500*535];
  c.clearRect(0,0,800,535);
  if(map.naturalWidth){
    c.globalAlpha=atlas?.32:.93;c.drawImage(map,0,0,800,535);c.globalAlpha=1;
  }
  if(atlas){
    c.strokeStyle='#80dded20';c.lineWidth=.7;c.beginPath();
    for(let n=0;n<40;n++){c.moveTo(n*20,0);c.lineTo(n*20,535);}
    for(let n=0;n<30;n++){c.moveTo(0,n*535/30);c.lineTo(800,n*535/30);}c.stroke();
    const recent=new Set(log.history[0]?.fresh);
    for(const key of log.cells){
      const x=key%40*20,y=Math.floor(key/40)*535/30;
      c.fillStyle=recent.has(key)?'#ffad3073':'#3c92c77c';c.fillRect(x,y,19,17);
      c.strokeStyle='#73d9ff88';c.strokeRect(x,y,19,17);
    }
  }
  if(path?.length){
    c.beginPath();for(const p of path)c.lineTo(...xy(p));
    c.lineJoin='round';c.lineWidth=8;c.strokeStyle='#071824';c.stroke();c.lineWidth=4;c.strokeStyle='#ffb515';c.stroke();
  }
  for(const [label,x,y] of districts){
    const [a,b]=xy({x,y});c.font='600 16px sans-serif';c.textAlign='center';c.lineWidth=4;
    c.strokeStyle='#041216';c.strokeText(label,a,b-14);c.fillStyle=log.visits[label]>=5?'#ffd486':'#ecffff';c.fillText(label,a,b-14);
  }
  for(const [p,color] of [[goal,'#ffca7c'],[station,'#bdb1ff'],[fix,'#72dfff']]){
    if(!zone(p))continue;
    const [x,y]=xy(p);
    for(const radius of p===fix?[9,48,102,155]:[9]){
      c.beginPath();c.arc(x,y,radius,0,Math.PI*2);c.strokeStyle=radius===9?'#001923':color+'88';c.lineWidth=radius===9?4:1;c.stroke();
      if(radius===9){c.fillStyle=color;c.fill();}
    }
  }
  c.textAlign='right';c.fillStyle='#afc7cc';c.font='14px sans-serif';c.fillText('US Census roads  ·  Mapzen terrain',783,520);
}

export function attachAtlas(host){
  const gps=window.RD01Location,phone=window.RD01PhoneGps;
  let phoneInfo={},pendingSave=0;
  function flush(){if(pendingSave)save();}
  const schedule=()=>{pendingSave||=setTimeout(save,4000);};
  addEventListener('pagehide',flush);
  let sim=false,storageKey,log,recorder,places={},fix=null,location={},car=null,here=null;
  let r=null,received=-Infinity,rtt=0,blocked=false,page='bridge',desk='summary',tab='map',arcade=false;
  let selected=0,manual=null,destination=null,plan=null,routeFrom=null,via=false,plug=0,routes=null,loading=false;
  let lastGPS=-Infinity,lastUI=-Infinity,lastSample=-Infinity,lastMap='',previousFrame=null;
  let question=null,paused=false,feedback='',wipeTimer=0,storageError=false;
  const sample=document.createElement('canvas');sample.width=10;sample.height=6;
  const pixels=sample.getContext('2d',{willReadFrequently:true});
  const save=()=>{clearTimeout(pendingSave);pendingSave=0;try{localStorage.setItem(storageKey,JSON.stringify(log));storageError=false;}catch{storageError=true;}};
  const parked=()=>vehicle(r,performance.now()-received)?.parked===true&&
    !(fix?.speed>.7)&&!document.hidden;
  const eligible=()=>parked()&&!blocked;
  const slot=()=>plan?.list[plug];
  const length=()=>via&&slot()?.next!=null?slot().leg+slot().next:plan?.travel;
  const energy=()=>car?.soc??(manual&&Date.now()>=manual.at&&Date.now()-manual.at<=1800000?manual.v:null);
  let pin=null,questionRoute=null,nearSince=null,nearPlace=null,shownAt=performance.now(),origin=null;
  const named=Object.fromEntries(districts.map(([name,x,y],i)=>['area'+i,{name,x,y}]));
  const startPoint=()=>origin?destPoint(origin):fix;
  const destPoint=key=>key==='pin'?pin:places[key]??named[key];
  const destLabel=key=>key==='pin'?'Map pin':labels[key]??named[key]?.name;
  function picked(point){
    pin=point;pins();selectRoute('pin');
  }
  const routeChart=starMap($('route-chart'),'route',picked,draw);
  function localMaps(){desk='route';host.go('car');}
  let openingRegional=false;
  function maps(query){
    // The regional and local screens share the Maps tab. Avoid creating the legacy
    // map's large star field or loading its street index underneath it.
    openingRegional=true;
    try{localMaps()}finally{openingRegional=false}
    const to=destPoint(destination);
    host.regional.open(query==null&&to&&!host.regional.summary()?{from:origin?startPoint():null,to,name:destLabel(destination)}:null,query);
  }
  const resetPlan=()=>{plan=null;routeFrom=null;via=false;plug=0;};
  function options(id,items){
    $(id).replaceChildren(...Object.entries(items).map(([key,label])=>new Option(label,key)));
  }
  options('spot-mine',choices);options('spot-bot',choices);options('save-place',labels);
  function pins(){
    places=parse(gps?.saved());
    const old=$('choose-place').value;
    const choices=Object.fromEntries(Object.entries(labels).filter(([k])=>finite(places[k]?.x)&&finite(places[k]?.y)));
    options('choose-place',{'':'Destination…',...choices,...Object.fromEntries(Object.entries(named).map(([k,v])=>[k,v.name])),...(pin?{pin:'Map pin'}:{})});
    options('route-origin',{'':'My location',...choices,...Object.fromEntries(Object.entries(named).map(([k,v])=>[k,v.name]))});
    if(origin&&!destPoint(origin))origin=null;
    $('route-origin').value=origin||'';
    if(destPoint(old))$('choose-place').value=old;
    if(destination&&!destPoint(destination))destination=null;
    resetPlan();
  }
  function decorate(){
    document.body.classList.toggle('dusk',log.dusk&&log.points>=50);
    $('p-game').classList.toggle('blue',!!(log.blue&&log.useBlue));
  }
  function switchSource(simulated){
    flush();
    if(simulated&&phoneInfo.recording)phone?.record?.(false);
    phoneInfo={};fix=here=questionRoute=null;lastGPS=-Infinity;
    sim=simulated;storageKey=sim?'rd01-atlas-sim-v1':'rd01-atlas-v1';
    log=load(localStorage,storageKey);recorder=new Recorder(log);
    selected=0;manual=null;destination=null;previousFrame=null;resetPlan();
    $('spot-mine').value=log.picks[0];$('spot-bot').value=log.picks[1];
    $('ev-cap').value=log.config.capacity??'';$('ev-eff').value=log.config.eff;
    $('ev-res').value=log.config.reserve;$('ev-soc').value='';
    decorate();
  }
  switchSource(false);pins();
  let checkBacklog=true;
  function importTrips(){
    if(sim||!checkBacklog)return false;
    let source=phone,batch=parse(phone?.pending?.(),[]);
    if(!batch?.length){source=gps;batch=parse(gps?.pending?.(),[]);}
    if(!Array.isArray(batch)||!batch.length){checkBacklog=false;return false;}
    for(const point of batch){
      const past=freshGPS(point);
      if(!past||!finite(point.at)||point.at>Date.now()+1000||point.at<=(log.syncedAt||0))continue;
      recorder.update({at:point.at,car:null,fix:past,place:locate(past,places),forecast:null,seen:null});
      log.syncedAt=point.at;
    }
    save();
    if(!storageError)source.acknowledge(batch.at(-1).stamp);
    checkBacklog=!storageError&&(source===phone||batch.length===256);
    return checkBacklog;
  }
  function readGPS(){
    const previous=!!phoneInfo.recording;
    phoneInfo=!sim&&phone?.record?parse(phone.read()):{};
    if(previous!==!!phoneInfo.recording){
      flush();recorder=new Recorder(log);nearPlace=questionRoute=null;
      if(log.active){log.active.gap=true;schedule();}
    }
    location=parse(gps?.read());
    if(phoneInfo.recording)location={...location,fix:phoneInfo.fix,source:'Phone GPS',state:phoneInfo.state};
    fix=freshGPS(location.fix);here=locate(fix,places);
    if(!startPoint()){plan=null;routeFrom=null;via=false;plug=0;}
  }
  function checkSheet(){
    const c=r?.status.controller,f=host.frame();
    text('check-title',c?.faults.length?'Fault reported':blocked&&r?'Review advisories':'System check');
    const list=[
      ['Pi link',r?Math.round(rtt)+' ms':'Disconnected'],
      ['Pico',finite(c?.age_ms)?Math.round(c.age_ms)+' ms old':'Unavailable'],
      ['Camera',f&&performance.now()-f.at<1500?(f.fps?f.fps+' fps':'Live'):'Unavailable'],
      ['Head',c?.faults.length?'Fault reported':c?.reference_valid&&c.sensors_valid?'Referenced':'Unverified'],
      ['Location',fix?(location.source||'Position')+' ±'+Math.ceil(fix.precision)+' m':location.state||'Off'],
      ['Pi temperature',finite(r?.host?.cpu_temp_c)?Math.round(r.host.cpu_temp_c)+' °C':'Unavailable'],
      ['Pico temperature',c?.temperature_valid?Math.round(c.temperature_c)+' °C':'Unavailable']];
    const holder=$('check-list');
    if(!holder.childElementCount)for(const [label] of list){
      const dt=document.createElement('dt');dt.textContent=label;
      holder.append(dt,document.createElement('dd'));
    }
    list.forEach(([,val],i)=>{
      const el=holder.children[i*2+1];el.textContent=val;
      el.className=val==='Fault reported'?'fail':/Unavailable|Unverified|Disconnected|Off|Waiting|Stale|disabled|accuracy|needed/.test(val)?'pending':'';
    });
    text('check-note',c?.faults.length?'Check the fault log. No automatic movement.':blocked&&r?'Review the active advisories in Health.':'Live readings update independently.');
  }
  function compute(){
    if(openingRegional)return;
    if(!destination&&!(fix&&Object.keys(places).length)&&(page!=='car'||desk!=='route'||host.regional?.active()))return;
    if(!routes){
      if(!loading){
        loading=true;
        import('./routes.mjs').then(m=>{routes=m;compute();draw();}).catch(()=>{text('route-data','Offline map pack unavailable.');});
      }
      return;
    }
    if(!startPoint()||(!destination&&(page!=='car'||desk!=='route')))return;
    if(routeFrom&&distance(routeFrom,startPoint())<.09)return;
    const id=via&&slot()?.id;
    plan=routes.routing(startPoint(),destPoint(destination),$('plug-type').value);routeFrom=startPoint();
    plug=Math.max(0,plan.list.findIndex(s=>s.id===id));
    if(id&&slot()?.id!==id)via=false;
  }
  function forecast(){
    const basis=profile(log,log.active?.from??here,destination);
    return consumption(energy(),length(),{...log.config,eff:basis.eff??log.config.eff});
  }
  function home(){
    const stats=profile(log,here,'home');
    const charge=energy();
    const estimate=charge==null?null:here==='home'?charge:stats.cost==null?null:charge-stats.cost;
    return {stats,charge,estimate};
  }
  function selectRoute(key){
    questionRoute=null;
    if(key&&!destPoint(key))return 'Save '+destLabel(key)+' in Places first.';
    if(host.regional.summary())host.regional.stop();
    destination=key||null;$('choose-place').value=key||'';resetPlan();compute();draw();
    return !key?'Route ended.':fix?'Planning to '+destLabel(key)+'.':'Waiting for location.';
  }
  function sightings(obs,now){
    const f=host.frame();
    if(!log.active||!log.enabled||!f||now-f.at>500||f.at-lastSample<650||
      r?.status.camera.status!=='observing'||!(finite(r.camera.frame_age_ms)&&r.camera.frame_age_ms>=0&&r.camera.frame_age_ms<500))return null;
    lastSample=f.at;
    const found=[];
    for(const o of obs){
      if(!['truck','car','bus'].includes(o.name)||!(o.hits>=2&&o.confidence>=.8))continue;
      const b=o.box;
      if(!b||b.w<.045||b.h<.04)continue;
      if(o.name==='truck')found.push('Truck');
      if(o.name==='bus'){found.push('Bus');continue;}
      const {width:w,height:h}=f.canvas;
      try{
        const x=b.x+.28*b.w,y=b.y+.46*b.h,width=b.w*.44,height=b.h*.28;
        let col;
        if(f.sample){
          const rgb=f.sample(x,y,width,height);
          if(!rgb)continue;
          col=detectColour(rgb);
        }else{
          pixels.drawImage(f.canvas,w*x,h*y,w*width,h*height,0,0,10,6);
          col=detectColour(pixels.getImageData(0,0,10,6).data);
          pixels.clearRect(0,0,10,6);
        }
        if(col)found.push(col+' '+o.name);
      }catch{continue;}
    }
    const confirmed=found.filter(k=>previousFrame&&now-previousFrame.at<2500&&previousFrame.found.includes(k));
    previousFrame={found,at:now};return confirmed;
  }
  function tick(obs=null,force=false){
    const now=performance.now();
    car=vehicle(r,now-received);
    if(document.hidden){fix=null;here=null;suspend();return;}
    if(importTrips())return;
    if(now-lastGPS>=950){readGPS();lastGPS=now;compute();}
    if(!eligible()){suspend();}
    suggest(now);
    const {dirty,trip}=recorder.update({at:Date.now(),car,fix,place:here,forecast:forecast(),seen:obs?sightings(obs,now):null});
    if(trip)save();else if(dirty)schedule();
    if(trip){
      previousFrame=null;selected=0;lastMap='';
      if(destination&&!origin&&here===destination)selectRoute(null);
      if(page==='car')openDesk('summary');
    }
    if(force||trip||now-lastUI>=480){draw();lastUI=now;}
  }
  function suspend(){
    if(arcade||question!==null&&!paused)host.silence();
    if(arcade){arcade=false;host.stop();$('atlas-desk').hidden=false;host.go('bridge');}
    if(question!==null&&!paused){paused=true;text('trivia-line','Paused. Ask to resume when parked.');}
  }
  function suggest(now){
    if(questionRoute&&(now>questionRoute.until||here!==questionRoute.place||destination||document.hidden||(blocked&&r)||page!=='bridge'&&!(page==='car'&&desk==='route')))questionRoute=null;
    if(!here||here!==nearPlace){nearPlace=here;nearSince=now;return;}
    if(origin||destination||host.regional.summary()||questionRoute||sim||blocked&&r||arcade||host.asleep()||
       (page!=='bridge'&&!(page==='car'&&desk==='route'))||now-nearSince<3000||now-shownAt<3000||
       car?.speed>4||fix?.speed>1.2||log.active||r?.companion?.mode==='sentry')return;
    if(!host.canAsk())return;
    const suggestion=commute(log,here,places,Date.now());
    if(!suggestion)return;
    const arrived=log.history[0];
    if(arrived?.to===here&&Date.now()-arrived.at<900000)return;
    log.prompts??={};log.prompts[here]=suggestion.key;save();
    questionRoute={...suggestion,until:now+18000};
    host.reply(suggestion.text);
  }
  function answer(cmd){
    if(!questionRoute||performance.now()>questionRoute.until||document.hidden||!['yes','no','yes please','not now'].includes(cmd))return false;
    const q=questionRoute;questionRoute=null;
    readGPS();
    if(!fix||here!==q.place){host.reply('I lost the location.');return true;}
    const accept=cmd.startsWith('yes');
    host.reply(accept?selectRoute(q.destination):'Okay.');
    if(accept&&(phoneInfo.recording||q.learned))maps();
    draw();return true;
  }
  function memory(){return routine(log,origin??log.active?.from??here,destination,Date.now());}
  function renderSky(chart,expand=false){
    const site=slot();
    chart({terrain:map,roads:routes?.roads,fix:startPoint(),goal:destPoint(destination),
      path:via&&site?site.path():plan?.line,site:via||expand?site:null,trail:memory()?.trace,coverage:log.cells});
  }
  // Bridge only needs a trip summary. The interactive map lives in Maps.
  function guidance(){
    const recent=parked()&&log.history[0]&&Date.now()-log.history[0].at<90000;
    const nav=host.regional.summary();
    const visible=!!(nav||destination||log.active||recent||storageError);
    $('trip-strip').toggleAttribute('hidden',!visible);
    $('pilot-queries').toggleAttribute('hidden',visible);
    if(!visible)return;
    const cue=nav?.drive&&!nav.lost&&nav.distance;
    text('guide-distance',cue||'');text('guide-eta',cue?nav.eta:'');
    $('trip-strip').classList.toggle('guidance',!!cue);
    const arrow=$('trip-strip').querySelector('svg:first-child');
    arrow.querySelector('path').setAttribute('d',!cue?'M3 20 11 3l10 17-10-4Z':
      nav.kind==='Arrive'?'M5 22V2H19L16 6 19 10H7V22Z':
      nav.kind==='U-turn'?'M2 23V11a9 9 0 0 1 18 0v1h3l-6 8-6-8h4v-1a4 4 0 0 0-8 0v12Z':
      'M1 23V15Q1 6 10 6H15V1L24 9 15 17V12H10Q7 12 7 15V23Z');
    arrow.style.transform=cue&&nav.turn<0?'scaleX(-1)':'';
    let head,side;
    if(cue){
      head=nav.road;
      side=nav.duration+' · '+num(nav.miles)+' mi';
    }else if(nav){
      head=(nav.drive?'':'Preview · ')+nav.name;
      side=nav.lost?'Route paused':num(nav.miles)+' mi · Route estimate';
    }else if(destination){
      const miles=length(),usual=memory(),preview=!!origin;
      head=(preview?'Preview · ':'')+destLabel(destination);
      const duration=usual?.minutes&&!log.active?'Usually '+Math.round(usual.minutes)+' min':
        miles!=null?'~'+Math.max(1,Math.round(miles/28*60))+' min':'';
      side=!startPoint()?'Waiting for location':miles==null?'No route estimate':num(miles)+' mi  ·  '+duration;
    }else if(log.active){
      head='Trip in progress';side=num(log.active.miles)+' mi';
    }else{
      const trip=log.history[0];
      head=trip?'Trip saved · '+num(trip.mi)+' mi':'Trip history';
      side=trip?.award?'+'+trip.award+' points':'Details';
    }
    text('guide-main',head);text('guide-side',storageError?'History unavailable':side);
  }
  function summary(){
    const t=log.history[selected],{stats,charge,estimate}=home();
    text('trip-time',t?new Date(t.at).toLocaleString():'LOCAL TRIP HISTORY');
    text('trip-title',title(t));
    text('trip-forecast',pct(t?.forecast));text('trip-actual',pct(t?.actual));
    $('trip-fill').style.width=(t?.actual??0)+'%';
    text('trip-length',t?num(t.mi)+' mi · '+num(t.minutes,0)+' min':'No completed trips');
    text('trip-points',t?.award?'+'+t.award+' points':'');
    text('trip-note',t?(t.gap?'Partial location coverage. ':'')+(t.patches.length?t.patches.join(', ')+' patch earned. ':t.fresh.length+' new cells. ')+(t.actual==null?'Arrival charge unavailable.':''):'Drive normally. A trip needs at least 0.1 mile and a confirmed stop.');
    $('trip-older').disabled=selected+1>=log.history.length;$('trip-newer').disabled=!selected;
    text('now-source',charge!=null&&car?.soc==null?'Manual estimate':'Charge now');
    text('now-charge',pct(charge));text('return-cost',stats.cost==null?'—':num(stats.cost,1)+' pts');
    text('return-charge',pct(estimate));text('trip-reserve',pct(log.config.reserve));
    const diff=estimate-log.config.reserve;
    text('return-note',charge===null?'Waiting for verified charge. You can enter a planning value.':here==='home'?'At your saved Home.':estimate===null?'Needs a measured return from this saved place. Try Route for a planning estimate.':num(Math.abs(diff))+' percentage points '+(diff<0?'below':'above')+' reserve. Heating and detours can change this.');
  }
  function efficiency(){
    const t=log.history[selected];
    text('eff-route',title(t));text('eff-now',num(t?.eff));text('eff-prior',num(t?.baseline));
    text('eff-used',t?.used?num(t.used,2)+' kWh':'—');
    const diff=t?.eff&&t.baseline?100*(1-t.baseline/t.eff):null;
    text('eff-result',diff==null?'Learning this trip':Math.round(Math.abs(diff))+'% '+(diff>=0?'less':'more')+' energy');
    text('eff-note',!t?.eff?'Needs verified odometer and consumed energy counters. A manual entry stays out of history.':'Energy varies with conditions. Trip points stay the same.');
    const values=t?.eff?(t.from&&t.to?log.history.slice(selected).filter(v=>v.from===t.from&&v.to===t.to&&v.eff).slice(0,9).reverse():[t]):[];
    text('eff-chart-note',values.length?'Oldest to newest · Measured trips':'No measured trip selected.');
    $('eff-chart').replaceChildren(...values.map(v=>{
      const bar=document.createElement('div'),tag=document.createElement('span');
      bar.style.height=85*v.eff/Math.max(...values.map(x=>x.eff))+'%';tag.textContent=num(v.eff);bar.append(tag);return bar;
    }));
  }
  function routeUI(){
    const status=location.state&&location.state!=='Off'?location.state:'Location off';
    text('gps-label',origin?'Preview from '+destLabel(origin):fix?(location.source||'Location')+' ±'+Math.round(fix.precision)+' m':status);
    const site=slot(),mi=length(),dest=destPoint(destination),km=forecast();
    const routineInfo=memory();
    text('route-memory',routineInfo?.count>=2?(routineInfo.timed?'This time of day':'Usual trip')+' · '+Math.round(routineInfo.minutes)+' min over '+routineInfo.count+' trips'+(routineInfo.trace?' · Gold dots show your usual corridor':''):'');
    $('clear-route').disabled=!destination;
    $('set-route').disabled=!$('choose-place').value;
    text('route-heading',!dest?'Plan a trip':mi==null?destLabel(destination):destLabel(destination)+' · '+num(mi)+' mi');
    const pace=profile(log,log.active?.from??here,destination).minutes;
    const mins=mi==null?null:Math.max(1,Math.round(mi/28*60));
    const eta=mins&&!via?new Date(Date.now()+60000*mins).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):null;
    $('save-map-pin').hidden=destination!=='pin'||!gps?.rememberPoint||sim||fix?.speed>.7||!!car&&!parked();
    text('route-data',!startPoint()?'Select a starting area or enable location. Tap the map to place a pin.':!zone(startPoint())?'Outside the Riverside map.':!dest?'Choose a place or tap the map to drop a destination pin.':mi==null?'No connected road estimate.':(via?'Charging time unknown':eta+' at 28 mph avg.')+(km==null?'':' · '+(car?.soc==null?'Manual est. ':'Est. arrival ')+pct(km))+(pace&&!via?' · Usual '+Math.round(pace)+' min':''));
    text('plug-name',site?(plug+1)+' / '+plan.list.length+' · '+site.name.slice(0,39):'No matching listings');
    text('plug-info',site?site.address+' · '+[site.dc?'DC':'',site.ac?'AC':''].filter(Boolean).join('/')+' · '+num(site.leg)+' mi'+(site.delta!=null?' · +'+num(site.delta)+' mi detour':'')+' · Availability unknown':'Listings are offline. Verify access separately.');
    $('prev-plug').disabled=!site||!plug;$('next-plug').disabled=!site||plug===plan.list.length-1;
    $('via-plug').disabled=site?.next==null;text('via-plug',via?'Direct':'Via charger');
    const id=JSON.stringify([routeFrom,fix?.stamp,destination,plug,via,map.complete,site?.id]);
    renderSky(routeChart,!$('charge-detail').hidden);
  }
  function gamesUI(){
    const ready=eligible(),valid=parked();
    const quiet=!valid&&!!(car||fix?.speed>.7||log.active);
    $('atlas-quiet').hidden=!quiet;
    for(const el of $('atlas-desk').querySelectorAll('.apair'))el.hidden=quiet||el.id!=='atlas-'+tab;
    text('balance',log.points+' points');
    if(quiet)return;
    if(tab==='map'){
      const n=log.history[0]?.fresh?.length||0;
      text('atlas-total',log.cells.length+' CELLS · LOCAL ONLY');
      text('atlas-title',!log.enabled?'Progress paused':n?n+' new cells':'Your map');
      text('atlas-note',!log.enabled?'Resume to earn points and reveal visited areas.':'Location reveals each area. Five trips through a district earn its patch.');
      text('atlas-toggle',log.enabled?'Pause progress':'Resume progress');
      const key=JSON.stringify([log.cells.length,log.visits,fix?.stamp,map.complete]);
      if(key!==lastMap){
        chart($('coverage-chart'),log,fix);
        $('patches').replaceChildren(...districts.map(([name])=>{
          const tag=document.createElement('span'),v=log.visits[name]||0;
          tag.textContent=name+'  '+(v>=5?'◆ '+v:v+'/5');
          if(v>=5)tag.style.color='#ffce80';return tag;
        }));
        lastMap=key;
      }
    }else if(tab==='score'){
      const last=log.lastRound,prior=!log.round.length&&last,rows=prior?last.rows:log.round;
      text('round-id',prior?'ROUND COMPLETE':rows.length+' / 5 TRIPS');
      $('spot-grid').replaceChildren(...[0,1].map(i=>{
        const row=document.createElement('div'),bars=document.createElement('div');bars.className='arow';
        row.textContent=(i?'RD01':'You')+' · '+choices[(prior?last.picks:log.picks)[i]]+' · '+rows.filter(x=>x[i]).length;
        for(let j=0;j<5;j++){const m=document.createElement('i');if(rows[j]?.[i])m.className='hit';bars.append(m);}
        row.append(bars);return row;
      }));
      text('last-round',last?'Last result · '+last.scores.join(' – ')+' · '+(last.scores[0]===last.scores[1]?'Draw':last.scores[0]>last.scores[1]?'You win':'RD01 wins'):'Picks repeat automatically after five trips.');
      const lock=!!log.round.length||!!log.active;
      $('spot-mine').disabled=$('spot-bot').disabled=$('spot-set').disabled=lock;
      if(lock)text('spot-note','Finish the current round before changing picks.');
    }else if(tab==='prizes'){
      const have=log.points>=50;
      text('prize-note',have?'Dusk unlocked.':(50-log.points)+' points to go. Five points for each of the first two trips per day.');
      $('dusk-set').disabled=!have;text('dusk-set',log.dusk?'Use original':'Use Dusk');
      text('blue-note',log.blue?'Spotting reward earned.':'Win a spotting round to unlock this finish.');
      $('blue-set').disabled=!log.blue;text('blue-set',log.useBlue?'Original finish':'Use blue');
    }else{
      text('arcade-note',ready?'Park confirmed.':'Requires fresh vehicle data confirming Park and no active alerts.');
      $('play-blockade').disabled=$('quiz-go').disabled=!ready;
      $('quiz-yes').disabled=$('quiz-no').disabled=!ready||paused||question===null;
      $('quiz-end').disabled=question===null;text('quiz-go',paused?'Resume':'Start trivia');
    }
  }
  function draw(){
    if(page==='bridge')guidance();
    if(page==='health'&&!$('system-sheet').hidden)checkSheet();
    if(page==='car'&&!openingRegional&&!host.regional.active()){
      if(desk==='summary')summary();
      if(desk==='energy')efficiency();
      if(desk==='route')routeUI();
      if(desk==='settings'){
        text('location-status',fix?(here?labels[here]:location.source||'Location')+' ±'+Math.round(fix.precision)+' m':location.state||'Location unavailable');
        text('gps-help',location.hasGps===false?'Network location only. A connection may be needed. You can also save a pin on Maps.':location.source==='Network'?'Network location only. May need internet. Only fresh positions within 40 m qualify. Saved places are encrypted.':'Uses Android location in the foreground. Network location may require internet. Saved places are encrypted.');
        $('record-trips').hidden=!gps?.record||sim;
        const phoneTrips=!!phoneInfo.recording;
        $('phone-trips').hidden=$('phone-trip-status').hidden=!phone?.record||sim;
        $('phone-trips').disabled=!phoneTrips&&(!phoneInfo.enabled||!!location.recording);
        text('phone-trips',phoneTrips?'Stop phone trips':'Record trips from phone');
        text('phone-trip-status',phoneInfo.issue||(phoneTrips?'Phone trips on · '+(phoneInfo.state||'Waiting')+' · Stop here or in notifications.':
          location.recording?'Stop tablet recording first.':!phoneInfo.enabled?'Select a phone in Maps first.':
          'Includes background trips. Trip summaries and optional Atlas cells stay here. Stops when RD01 closes.'));
        $('record-trips').disabled=phoneTrips||!location.canRecord&&!location.recording;
        text('record-trips',location.recording?'Stop background trips':'Track trips in background');
        $('record-status').hidden=!gps?.record||sim;
        text('record-status',location.recordIssue||(location.recording?'Recording locally · Trips sync when you return.':'Enable precise location first. Trips stay on this device.'));
        $('gps-enable').disabled=!gps||location.canRecord;$('gps-off').disabled=!location.enabled;
        $('pin-here').disabled=!fix||fix.speed>.7||car&&!parked();$('forget-pin').disabled=!places[$('save-place').value];
        $('save-ev').disabled=!!(car&&!parked()||fix?.speed>.7);
      }
    }
    if(page==='game'&&!arcade)gamesUI();
  }
  function openDesk(key){
    desk=key;
    text('screen-name','MAPS');
    $('maps-tab').classList.add('sel');
    for(const b of document.querySelectorAll('[data-desk]'))b.classList.toggle('chosen',b.dataset.desk===key);
    for(const n of $('drive-desk').querySelectorAll('.apair'))n.hidden=n.id!=='desk-'+key;
    if(key==='route'){lastMap='';compute();}
    draw();
  }
  function openAtlas(key){
    tab=key;lastMap='';
    for(const b of document.querySelectorAll('[data-atlas]'))b.classList.toggle('chosen',b.dataset.atlas===key);
    draw();
    const radar=$('radar-beam');
    const canvas=$('coverage-chart'),box=canvas.parentElement;
    const scale=Math.min(box.clientWidth/800,box.clientHeight/535);
    const cx=zone(fix)?fix.x/45:400,cy=zone(fix)?fix.y/22500*535:267.5;
    radar.style.left=(box.clientWidth/2+(cx-400)*scale)+'px';
    radar.style.top=(box.clientHeight/2+(cy-267.5)*scale)+'px';radar.classList.remove('scan');
    if(key==='map'&&eligible()&&log.cells.length){void radar.offsetWidth;radar.classList.add('scan');}
  }
  function quiz(cmd){
    if(cmd==='end trivia'){question=null;paused=false;text('trivia-line','Trivia ended.');return;}
    if(cmd==='pause trivia'&&question!==null){paused=true;text('trivia-line','Paused. Say “Droid, resume trivia.”');return;}
    if(!eligible()){host.reply('Trivia requires confirmed Park.');return;}
    if(cmd==='start trivia'){question=Math.floor(Math.random()*questions.length);feedback='';paused=false;}
    else if(question===null)return;
    else if(cmd==='resume trivia')paused=false;
    else if(['true','false'].includes(cmd)&&!paused){
      feedback=((cmd==='true')===questions[question][1]?'Correct. ':'That was '+questions[question][1]+'. ');
      question=(question+1)%questions.length;
    }else return;
    const q=feedback+'True or false? '+questions[question][0];text('trivia-line',q);host.reply(q);
  }
  function enterArcade(){
    if(!eligible()){host.reply('Blockade needs confirmed Park and no active alert.');return false;}
    quiz('end trivia');host.go('game');arcade=true;$('atlas-desk').hidden=true;return true;
  }
  function closeArcade(){arcade=false;host.stop();$('atlas-desk').hidden=false;openAtlas('games');}
  function phrase(cmd){
    if(answer(cmd))return true;
    if(['navigate home','navigate to work','take me home','go home','take me to work','go to work','navigate to the store','navigate to the charger','navigate to my regular stop'].includes(cmd)){
      origin=null;$('route-origin').value='';resetPlan();
    }
    if(['show maps','show map','open maps'].includes(cmd)){maps();return true;}
    if(['enter address','guided entry'].includes(cmd)){maps('guided entry');return true;}
    if(['plan a trip','enter destination','find destination','search destinations'].includes(cmd)){maps('');return true;}
    const find=/^(?:find|navigate to) (.+)$/.exec(cmd);
    if(find&&!['work','the store','the charger','my regular stop'].includes(find[1])){
      maps(find[1]);return true;
    }
    if(cmd==='map first'){maps();return true;}
    if(cmd==='camera first'){host.camera();return true;}
    if(['nearest charger','show chargers'].includes(cmd)){
      localMaps();charging(true);host.reply(slot()?slot().name+', '+num(slot().leg)+' miles.':'Waiting for a nearby charging location.');return true;
    }
    if(['how far to go','when will we arrive','how long to get home','how long to get to work'].includes(cmd)){
      const nav=host.regional.summary();
      if(nav&&['how far to go','when will we arrive'].includes(cmd)){
        host.reply(nav.lost?'Route paused.':num(nav.miles)+' miles to '+nav.name+'.');return true;
      }
      const key=cmd.endsWith('home')?'home':cmd.endsWith('work')?'work':destination;
      const history=routine(log,log.active?.from??here,key,Date.now());
      const mi=key&&key===destination?length():key&&fix&&destPoint(key)?routes?.routing(fix,destPoint(key))?.travel:null;
      host.reply(!key?'Choose a destination first.':mi==null?'No current route estimate.':
        num(mi)+' miles to '+destLabel(key)+'. '+(history?.minutes&&!log.active?'Usually '+Math.round(history.minutes)+' minutes.':'About '+Math.max(1,Math.round(mi/28*60))+' minutes at 28 miles an hour.'));
      return true;
    }
    const names={'take me home':'home','go home':'home','take me to work':'work','go to work':'work',
      'navigate to the store':'store','navigate to the charger':'plug','navigate to my regular stop':'other'};
    if(Object.hasOwn(names,cmd)){host.reply(selectRoute(names[cmd]));return true;}
    if(['cancel route','stop navigation'].includes(cmd)){host.reply(selectRoute(null));return true;}
    if(['start game','play a game','space game','blockade breaker'].includes(cmd)){
      if(enterArcade())host.play();return true;
    }
    if(['car hunt','traffic game','show atlas'].includes(cmd)){
      host.go('game');if(arcade)closeArcade();openAtlas(cmd==='show atlas'?'map':'score');return true;
    }
    if(['show trip','show route'].includes(cmd)){host.go('car');openDesk(cmd==='show trip'?'summary':'route');return true;}
    if(cmd==='navigate home'||cmd==='navigate to work')host.reply(selectRoute(cmd==='navigate home'?'home':'work'));
    else if(cmd==='end route')host.reply(selectRoute(null));
    else if(cmd==='where are we')host.reply(here?labels[here]:zone(fix)?.name||'No confirmed district.');
    else if(cmd==='battery level')host.reply(energy()==null?'No current battery reading.':(car?.soc==null?'Manual estimate ':'Charge ')+Math.round(energy())+' percent.');
    else if(cmd==='can i get home'){
      const {estimate}=home();host.reply(estimate==null?'I need a charge and a measured return from here.':
        (car?.soc==null?'Using your manual entry. ':'')+(estimate<0?'Estimated charge is insufficient.':'I estimate '+Math.round(estimate)+' percent at home, '+(estimate<log.config.reserve?'below':'at or above')+' your reserve.'));
    }else if(cmd==='trip points')host.reply(log.points+' trip points.');
    else if(cmd.endsWith('trivia')||question!==null&&['true','false'].includes(cmd)){quiz(cmd);draw();}
    else if(arcade&&['end game','game over'].includes(cmd))closeArcade();
    else return false;
    return true;
  }
  click('system-detail',()=>{$('system-sheet').hidden=false;checkSheet();});
  click('close-check',()=>{$('system-sheet').hidden=true;});
  function charging(open){
    $('charge-detail').hidden=!open;
    $('show-charge').setAttribute('aria-expanded',String(open));
    text('show-charge',open?'Charging stops −':'Charging stops ＋');draw();
  }
  click('show-charge',()=>charging($('charge-detail').hidden));
  click('route-places',()=>openDesk('settings'));
  $('choose-place').onchange=()=>{$('set-route').disabled=!$('choose-place').value;};
  click('trip-strip',()=>{if(destination||host.regional.summary())maps();else{desk='summary';host.go('car');}});
  document.querySelectorAll('[data-desk]').forEach(b=>b.onclick=()=>openDesk(b.dataset.desk));
  document.querySelectorAll('[data-atlas]').forEach(b=>b.onclick=()=>openAtlas(b.dataset.atlas));
  click('regional-map',()=>maps());
  click('summary-atlas',()=>{host.go('game');openAtlas('map');});
  click('trip-older',()=>{selected=Math.min(log.history.length-1,selected+1);draw();});
  click('trip-newer',()=>{selected=Math.max(0,selected-1);draw();});
  click('phone-trips',e=>{
    if(!e.isTrusted||sim||!phone?.record)return;
    phone.record(!phoneInfo.recording);lastGPS=-Infinity;
  });
  click('record-trips',e=>{if(e.isTrusted&&!sim)gps?.record?.(!location.recording);});
  click('gps-enable',()=>gps?.enable(true));click('gps-off',()=>{gps?.enable(false);fix=null;here=null;resetPlan();draw();});
  for(const forget of [false,true])click(forget?'forget-pin':'pin-here',()=>{
    const k=$('save-place').value,answer=!forget&&phoneInfo.recording&&fix?gps?.rememberPoint(k,fix.x,fix.y):gps?.remember(k,forget);
    text('pin-result',answer==='OK'?labels[k]+(forget?' removed.':' saved.'):answer||'Location unavailable.');
    pins();readGPS();draw();
  });
  click('save-ev',()=>{
    const values=['ev-cap','ev-eff','ev-res','ev-soc'].map(id=>$(id).value===''?null:Number($(id).value));
    const [capacity,eff,reserve,soc]=values;
    if((capacity!==null&&(capacity<1||capacity>250))||eff<.5||eff>12||reserve===null||reserve<0||reserve>90||soc<0||soc>100)
      return text('profile-note','Check capacity (1–250), mi/kWh (0.5–12), reserve (0–90) and charge (0–100).');
    log.config={capacity,eff,reserve};manual=soc==null?null:{v:soc,at:Date.now()};
    save();text('profile-note','Saved. Manual charge lasts 30 minutes. Verified data takes priority.');draw();
  });
  $('route-origin').onchange=()=>{origin=$('route-origin').value||null;resetPlan();compute();draw();};
  for(const key of ['home','work'])click('pin-'+key,()=>{
    if(!pin||sim||!gps?.rememberPoint||fix?.speed>.7||car&&!parked())return;
    const result=gps.rememberPoint(key,pin.x,pin.y);
    if(result==='OK'){pins();selectRoute(key);host.reply(labels[key]+' saved.');}
    else host.reply('Could not save this location.');
  });
  click('set-route',()=>selectRoute($('choose-place').value));
  click('clear-route',()=>{origin=null;$('route-origin').value='';selectRoute(null);});
  $('plug-type').onchange=()=>{resetPlan();compute();draw();};
  click('prev-plug',()=>{plug--;via=false;draw();});click('next-plug',()=>{plug++;via=false;draw();});
  click('via-plug',()=>{via=!via;draw();});
  click('atlas-toggle',()=>{log.enabled=!log.enabled;save();draw();});
  click('atlas-clear',()=>{
    if(wipeTimer){clearTimeout(wipeTimer);wipeTimer=0;clearMap(log);save();lastMap='';$('atlas-clear').classList.remove('confirm');text('atlas-clear','Erase map');draw();}
    else{$('atlas-clear').classList.add('confirm');text('atlas-clear','Confirm erase');wipeTimer=setTimeout(()=>{wipeTimer=0;$('atlas-clear').classList.remove('confirm');text('atlas-clear','Erase map');},3800);}
  });
  click('spot-set',()=>{
    const a=+$('spot-mine').value,b=+$('spot-bot').value;
    if(a===b)return text('spot-note','Choose two different categories.');
    log.picks=[a,b];save();text('spot-note','Picks saved for the next round.');draw();
  });
  click('dusk-set',()=>{log.dusk=!log.dusk;save();decorate();draw();});
  click('blue-set',()=>{log.useBlue=!log.useBlue;save();decorate();draw();});
  click('play-blockade',()=>{if(enterArcade())host.play();});
  click('close-arcade',closeArcade);click('game-end',closeArcade);
  click('quiz-go',()=>{quiz(paused?'resume trivia':'start trivia');draw();});
  click('quiz-end',()=>{quiz('end trivia');draw();});
  click('quiz-yes',()=>quiz('true'));click('quiz-no',()=>quiz('false'));
  map.onload=()=>{lastMap='';draw();};map.src='/relief.webp';compute();
  addEventListener('resize',()=>{lastMap='';draw();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){flush();questionRoute=null;suspend();}else{checkBacklog=true;shownAt=performance.now();lastGPS=-Infinity;}});
  setInterval(()=>{if(!document.hidden&&(!host.asleep()||location.enabled||phoneInfo.recording)&&nowNeeded())tick();},550);
  function nowNeeded(){return !!gps||!!r||!!log.active||page==='car'||page==='game';}
  return {
    phrase,eligible,maps,localMaps,answer,locations:()=>({fix,places,location}),
    saveRegional(key,p){
      if(!gps?.rememberPoint||sim)return 'This preview cannot save places.';
      if(fix?.speed>.7||car&&!parked())return 'Wait until parked to save a place.';
      const result=gps.rememberPoint(key,p.x,p.y);
      if(result==='OK')pins();
      return result||'Place storage unavailable.';
    },
    prompt:()=>questionRoute?.text,
    explanation:()=>questionRoute?.reason,
    lastTrip:()=>log.history[0],
    vehicleContext:()=>{
      const elapsed=performance.now()-lastGPS;
      const current=f=>f&&freshGPS({...f,age:f.age+elapsed});
      const handset=!sim&&phoneInfo.enabled?current(phoneInfo.fix):null;
      const position=handset||current(fix);
      return {here:position&&position.speed<=.7?locate(position,places):null,
        destination,detour:!!via,gpsAge:position?.age??null,gpsPhone:!!handset,gpsSpeed:position?.speed??null};
    },
    trips(key='summary'){desk=key;host.go('car');},
    page(name){
      if(page!==name&&arcade)closeArcade();
      if(page!==name&&!$('system-sheet').hidden)$('close-check').click();
      page=name;
      if(name==='game'&&!arcade)openAtlas(tab);
      if(name==='car')openDesk(desk);
      draw();
    },
    update(report,obs,latency,interrupt){
      r=report;received=performance.now();rtt=latency;
      if(report&&sim!==(r.simulation===true))switchSource(!sim);
      blocked=interrupt||!r;
      tick(obs);
    }
  };
}
