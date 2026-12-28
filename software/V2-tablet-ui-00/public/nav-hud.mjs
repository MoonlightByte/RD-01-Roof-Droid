import {Guidance} from './pilot.mjs';
import {unpackAddresses,houseNumber,postalCode} from "./addresses.mjs";
import {bound,inside,cities,fromTablet,toTablet,point,miles,dist,limit,bearing,delta,unpack,environment,describe} from './socal.mjs';
import {readMap,sceneryCache} from './map-pack.mjs';
import {paint,projection,prepareView} from './nav-scene.mjs';

const instruments=`
<canvas id="nx-world" aria-label="Southern California. Drag to explore. Pinch to zoom. Tap a road for a pin."></canvas>
<div class="nx-layer">
<svg class="nx-frame" viewBox="0 0 1536 1024" preserveAspectRatio="none">
 <path d="M10 124V39L32 18H151 M10 74H24 M48 7V27 M631 18H905 M768 0V34 M1385 18H1504L1526 39V124 M1488 7V27 M1512 74H1534 M10 899V957L31 978H54 M1 954H24 M37 968V989 M322 978H570 M460 964V991 M966 978H1214 M1076 964V991 M1482 978H1504L1526 956V899 M1500 968V989 M1512 955H1535"/>
</svg>
<div class="nx-housing nx-cue"><button class="nx-plate" id="nx-next" aria-label="Frame the route">
 <svg class="nx-arrow" viewBox="0 0 136 136"><path id="nx-direction" d="M9 132V85Q9 37 57 37H88V9L135 54L88 99V70H59Q42 70 42 87V132Z"/></svg>
 <div><strong id="nx-distance">RD01</strong><span id="nx-road">Loading map…</span></div>
</button></div>
<div class="nx-limit" hidden><span>SPEED<br>LIMIT</span><strong id="nx-mph"></strong></div>
<button class="nx-compass" id="nx-orient" aria-label="Recenter and follow">
 <svg viewBox="0 0 190 190" fill="none" stroke="#fff1dc" stroke-width="2"><circle cx="95" cy="95" r="77" fill="#040a10ed"/>
 <g id="nx-north"><path d="M95 2V30M95 160V188M2 95H30M160 95H188" stroke-width="3"/>
 <circle cx="95" cy="95" r="77" stroke-width="10" stroke-dasharray="1.6 18.56" />
 <text x="95" y="63" stroke="none" fill="#fff1dc" font-size="36" font-weight="700" text-anchor="middle">N</text>
 <path d="M95 76L116 132L95 117L74 132Z" fill="#ff951d" stroke="none"/><path d="M95 76L95 117L74 132Z" fill="#ffcb68" stroke="none"/></g></svg>
</button>
<div class="nx-tools">
 <button class="nx-key" id="nx-in" aria-label="Zoom in"><b>+</b></button>
 <button class="nx-key" id="nx-out" aria-label="Zoom out"><b>−</b></button>
 <button class="nx-key" id="nx-sound" aria-label="Toggle sound"><svg viewBox="0 0 48 48" fill="currentColor"><path d="M3 18H11L24 6V42L11 30H3Z"/><path id="nx-waves" d="M29 14Q39 24 29 34M35 7Q52 24 35 41" fill="none" stroke="currentColor" stroke-width="4"/></svg></button>
</div>
<div class="nx-ship" hidden><svg viewBox="0 0 208 206" fill="none" stroke="#fff1dc" stroke-width="2.6"><circle cx="104" cy="103" r="90" stroke-dasharray="10 10"/><path d="M1 103H27M181 103H207M104 3V19"/></svg><i></i></div>
<div class="nx-quick"><button id="nx-exit" aria-label="Back to Bridge"><span>‹ BRIDGE</span></button><button id="nx-open"><span>Destination</span></button><button id="nx-trips"><span>Trips</span></button></div>
<div class="nx-arrival nx-housing"><button id="nx-trip" class="nx-plate" aria-label="Open route planner"><i class="nx-dome"></i><div class="nx-est"><strong id="nx-eta">RD01</strong><span id="nx-total">Route planner</span></div></button></div>
<div id="nx-gps-panel" class="nx-video" hidden><div>
 <span id="nx-fix-status"></span>
 <div class="nx-reading"><b id="nx-speed">—</b><small>MPH</small></div>
 <div class="nx-reading"><b id="nx-track">—</b><small>COURSE</small></div>
</div></div>
<div class="nx-flags left"></div><div class="nx-flags right"></div>
<div class="nx-strip">
 <button id="nx-mic" aria-label="Talk to RD01"><svg viewBox="0 0 36 42" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><rect x="12" y="2" width="12" height="24" rx="6"/><path d="M5 18A13 13 0 0 0 31 18M18 32V40M11 40H25"/></svg><span>RD01</span></button>
 <button id="nx-two" aria-pressed="true"><span>2D</span></button><button id="nx-three" aria-pressed="false"><span>3D</span></button>
</div>
<div class="nx-origin"><button id="nx-phone" hidden>Phone GPS</button><b id="nx-mode">OFFLINE MAP</b><button id="nx-locate" hidden>Enable location</button></div>
<div class="nx-credit"><span>© OpenStreetMap contributors · ODbL · Mapzen</span></div>
<div id="nx-feedback" role="status" hidden></div>
<section id="nx-drawer" aria-label="Regional route planner" hidden>
 <div class="nx-title">
   <button id="nx-back" aria-label="Back to Maps"><svg viewBox="0 0 24 24"><path d="M20 12H4m7-7-7 7 7 7"/></svg>Maps</button>
   <h2 id="nx-title">Destination</h2>
   <button id="nx-close" aria-label="Go to Bridge">Bridge<svg viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
 </div>
 <div class="nx-entry">
  <div class="nx-query">
   <svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
   <input id="nx-search" type="search" placeholder="Where to? Address, city or saved place" aria-label="Search destinations" autocomplete="off" maxlength="140" enterkeyhint="search">
   <button id="nx-clear" aria-label="Clear search">×</button>
  </div>
  <button id="nx-talk" aria-label="Speak destination"><svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/></svg><span>Speak</span></button>
 </div>
 <div class="nx-answer">
   <p id="nx-result" role="status"></p>
   <button id="nx-cancel">Cancel</button>
   <button id="nx-more" hidden>More results ›</button>
   <button id="nx-options" aria-expanded="false" aria-controls="nx-advanced"><svg viewBox="0 0 24 24"><path d="M3 7h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="7" r="2.5"/><circle cx="14" cy="17" r="2.5"/></svg><span id="nx-toggle">Route options</span></button>
 </div>
 <div class="nx-content">
  <div id="nx-matches" hidden></div>
  <section id="nx-selection" hidden>
   <div class="nx-stops">
    <div><small>From</small><strong id="nx-origin-label"></strong></div>
    <div><small>To</small><strong id="nx-dest-label"></strong></div>
   </div>
   <button id="nx-confirm" hidden>Start route</button>
  </section>
  <section id="nx-advanced" hidden>
   <div class="nx-legs">
    <div class="nx-stops">
     <div><label for="nx-from">From</label><select id="nx-from"></select><button id="nx-pick-a" aria-label="Pin start on map">Pin</button></div>
     <div><label for="nx-to">To</label><select id="nx-to"></select><button id="nx-pick-b" aria-label="Pin destination on map">Pin</button></div>
    </div>
    <div class="nx-route-actions"><button id="nx-swap">⇅ Swap</button><button id="nx-go">Plan route</button></div>
   </div>
   <div class="nx-map-tools">
    <h3>Map tools</h3>
    <button id="nx-source" hidden></button>
    <div class="nx-tools-list">
      <button id="nx-region"><svg viewBox="0 0 24 24"><path d="m2 5 6-3 8 3 6-3v17l-6 3-8-3-6 3zm6-3v17m8-14v17"/></svg>Whole region</button>
      <button id="nx-local"><svg viewBox="0 0 24 24"><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M2 21h15M15 9h2c4 0 0 8 4 8 2 0 1-6 1-8l-3-4M10 7l-2 4h3l-2 4"/></svg>Riverside &amp; EV</button>
    </div>
    <div id="nx-pin-save" hidden><button id="nx-home">Pin as Home</button><button id="nx-work">Pin as Work</button></div>
   </div>
   <div id="nx-route-tools" hidden><strong id="nx-route-name"></strong><button id="nx-show">Full route</button><button id="nx-follow">Follow</button><button id="nx-end">End route</button></div>
  </section>
 </div>
 <div class="nx-note"><span>Southern California · Offline estimates</span><span>Check road signs. Closures and restrictions may be missing.</span></div>
</section>
</div>`;
const arrow={Right:'M9 132V85Q9 37 57 37H88V9L135 54L88 99V70H59Q42 70 42 87V132Z',Straight:'M53 130V55H16L68 3L120 55H83V130Z',Arrive:'M20 9H30V132H20ZM34 13H119L98 42L119 74H34Z','U-turn':'M9 130V58A53 53 0 0 1 115 58V85H134L99 127L62 85H83V56A21 21 0 0 0 41 56V130Z'};
const fmt=m=>m<145?Math.max(0,Math.round(m*3.28084/50)*50)+' ft':miles(m).toFixed(m>160934?0:1)+' mi';
const when=sec=>new Date(Date.now()+1000*sec).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
const minutes=sec=>sec>=3600?Math.floor(sec/3600)+'h '+Math.floor(sec%3600/60)+'m':Math.ceil(sec/60)+' min';
const offline=async name=>{
 const r=await fetch('/socal-'+name+'.bin');
 if(!r.ok)throw Error('Cannot read '+name);
 return r.arrayBuffer();
};

export function navigatorHUD(host){
 const root=document.createElement('section');root.id='flight-nav';root.hidden=true;
 root.innerHTML=instruments;document.body.append(root);
 const $=id=>document.getElementById('nx-'+id),set=(id,v)=>{const el=$(id);if(el.textContent!==v)el.textContent=v};
 const drawer=$('drawer'),world=$('world'),ship=root.querySelector('.nx-ship');
 const laptop=host.laptop===true;
 const packed=!host.read&&document.documentElement.dataset.mapPack==='2';
 const readAsset=host.read||(packed?readMap:offline);
 const view={...cities[0],heading:0,scale:.52,centered:false,three:false};
 let net,terrain,load,projected,route=null,d=0,following=true,drag,pick='to',toastTimer,ready=false;
 let guidance=new Guidance(),goal=null,replanning=false;
 let drive=false,fix=null,lastStamp=null,current=null,lastMotion=null,bearingNow=0,status='',planName='',lost=false;
 let startPin,endPin,lastPin;
 let centerOnFix=false;
 let usingPhone=false;
 $('phone').hidden=!host.phone;
 $('phone').onclick=e=>{
    if(!e.isTrusted||!host.phone||root.hidden)return;
    host.choosePhone();centerOnFix=true;lastStamp=null;lastMotion=null;
 };
 function locationControl(){
    const phone=host.phone?.();
    const active=!!phone?.enabled;
    if(active!==usingPhone){
       usingPhone=active;lastStamp=null;lastMotion=null;centerOnFix=true;
    }
    if(host.phone){
       const point=phone?.fix;
       $('gps-panel').hidden=!active;
       if(active){
          const speed=point?.speed,course=point?.course;
          set('fix-status',point?'LIVE':phone.state);
          set('speed',Number.isFinite(speed)?String(Math.round(speed*2.23694)):'—');
          // GPS course is direction of travel. Avoid reporting a heading at rest.
          set('track',speed>=2&&Number.isFinite(course)?String(Math.round(course)%360)+'°':'—');
       }
       $('phone').setAttribute('aria-pressed',String(active));
       $('phone').classList.toggle('ready',!!point);
       set('phone',!active?'Phone GPS':point?'Phone GPS · ±'+Math.ceil(point.precision)+' m · '+Math.floor(point.age/1000)+' s':'Phone · '+phone.state);
    }
    const info=host.location?.();
    if(host.receiver){
       const p=host.fix?.();
       set('source',host.receiver()?'Droid GPS · '+(p?'±'+Math.ceil(p.precision)+' m · '+Math.ceil(p.age/1000)+' s old':'waiting for fix')+' · Switch source':'Use droid GPS · Receiver required');
    }
    const requestable=info?.enabled===false||/permission/i.test(info?.state||'');
    const show=!active&&!laptop&&!route&&!fix&&!!host.enableLocation&&requestable;
    if($('locate').hidden===show)$('locate').hidden=!show;
    if(!laptop&&!route&&!fix){
       set('mode',active?(phone.fix&&!inside(fromTablet(phone.fix))?'OUTSIDE SOCAL':''):show?'':info?.enabled?(info.state==='Low accuracy'?'LOW ACCURACY':info.hasGps?'WAITING FOR GPS':'WAITING FOR NETWORK LOCATION'):'OFFLINE MAP');
    }
 }
 $('source').hidden=!host.switchReceiver;
 $('source').onclick=e=>{
    if(!e.isTrusted||!host.switchReceiver)return;
    cancelPlan();host.switchReceiver();lastStamp=null;lastMotion=null;
    centerOnFix=true;gpsTick();locationControl();
    set('result',host.receiver()?'Waiting for droid GPS.':host.phone?.()?.enabled?'Using phone GPS.':'Using tablet location.');
 };
 $('locate').onclick=e=>{
    if(!e.isTrusted||root.hidden||!host.enableLocation)return;
    centerOnFix=true;host.enableLocation();
    toast('A fresh location is needed to center the map.');
 };
 const catalog=new Map(cities.map(p=>[p.name,p]));
 const samples=['Riverside','UC Riverside'];
 let lastPaint=null;
 let worker=null,loadedRoute,seq=0,loadingId=0,request=0,releaseTimer,painting=false,queued=null,workerFailed=false;
 const pending=new Map();
 function job(op,input={},transfer=[]){
    const id=++seq;
    return new Promise((resolve,reject)=>{
       pending.set(id,{resolve,reject});
       try{worker.postMessage({id,op,...input},transfer)}
       catch(e){pending.delete(id);reject(e)}
    });
 }
 function release(){
    worker?.terminate();worker=null;
    for(const {reject} of pending.values())reject(Error('Map closed'));
    pending.clear();lastPaint=null;lookup=null;loadedRoute=queued=projected=load=net=terrain=null;ready=false;
    world.width=world.height=1;
 }
 async function loadPack(){
    const read=()=>Promise.all(['roads','height','city','land'].map(readAsset));
    let buffers=await read();
    if(!laptop&&!workerFailed&&globalThis.Worker&&globalThis.OffscreenCanvas){
      try{
        worker=new Worker(new URL('./nav-worker.mjs',import.meta.url),{type:'module'});
        worker.onmessage=({data:{id,value,error}})=>{
          const entry=pending.get(id);
          if(!entry){value?.close?.();return}
          pending.delete(id);
          if(error)entry.reject(Error(error));else entry.resolve(value);
        };
        worker.onerror=e=>{
          e.preventDefault();
          for(const {reject} of pending.values())reject(Error('Map worker unavailable'));
          pending.clear();workerFailed=true;
        };
        await job('init',{buffers,packed},buffers);
      }catch{
        worker?.terminate();worker=null;workerFailed=true;
        if(!buffers[0].byteLength)buffers=await read();
      }
    }
    if(!worker){net=unpack(buffers[0]);terrain=environment(...buffers.slice(1),packed?sceneryCache:null)}
    root.dataset.renderer=worker?'worker':'local';ready=true;
 }
 // Keep at most one rendering job plus the latest view. A slow paint cannot
 // fill the event queue with old camera positions or delay the motion keepalive.
 // Android's software WebView can ignore an even-odd clip over a canvas.
 // Clear the actual pixels occupied by the native preview after each map draw.
 const nativeWindow=!!window.RD01Documents?.saveFrame&&document.documentElement.classList.contains('software-screen');
 function revealPreview(){
    if(!nativeWindow||!world.width||!world.height)return;
    const g=world.getContext('2d'),u=Math.min(world.height/100,world.width/150);
    g.save();g.setTransform(1,0,0,1,0,0);
    g.clearRect(world.width-40.82*u,world.height-29.39*u,38.97*u,19.63*u);
    g.restore();
 }
 if(nativeWindow)world.getContext('2d',{alpha:true,willReadFrequently:true});
 async function drawNext(){
    if(painting||!queued||(!worker&&!terrain?.cache)||root.hidden)return;
    const task=queued;queued=null;
    // GPS, voice and clock ticks can update instruments with the exact
    // same map underneath. Reuse only the last successfully painted scene.
    if(lastPaint && lastPaint.route===task.route && lastPaint.key===task.key)return;
    painting=true;
    const {route:shown,key,...input}=task;
    if(loadedRoute!==shown){input.path=shown?.path??null;input.turns=shown?.turns;loadedRoute=shown}
    try{
      if(!worker){
        const active=terrain;
        await prepareView(active,input.view,input.rect);
        if(root.hidden||terrain!==active)return;
        projected=paint(world,net,terrain,input.view,shown,input.d,input.action,input.rect);
        revealPreview();lastPaint={route:shown,key};return;
      }
      const bitmap=await job('draw',input);
      try{
        if(root.hidden||!worker)return;
        if(world.width!==bitmap.width)world.width=bitmap.width;
        if(world.height!==bitmap.height)world.height=bitmap.height;
        world.getContext('2d',{alpha:false,willReadFrequently:document.documentElement.classList.contains('software-screen')}).drawImage(bitmap,0,0);
        revealPreview();
        lastPaint={route:shown,key};
        projected={geo:projection(input.view,input.rect.width*1024/input.rect.height)};
      }finally{bitmap.close()}
    }catch{
      if(!root.hidden&&!worker&&terrain?.cache)toast('Map detail unavailable');
      if(!root.hidden&&worker){
        workerFailed=true;release();
        load=loadPack();load.then(redraw).catch(()=>{load=null;toast('Map unavailable')});
      }
    }finally{painting=false;if(queued)void drawNext()}
 }
 function toast(msg){
    set('feedback',msg);$('feedback').hidden=false;clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{$('feedback').hidden=true},2600);
 }
 function menus(){
    const saved=host.saved?.()||{};
    for(const [id,label] of Object.entries({home:'Home',work:'Work',store:'Grocery',store2:'Store 2',plug:'Charger',other:'Regular stop'})){
      if(inside(fromTablet(saved[id])))catalog.set(label,{...fromTablet(saved[id]),name:label});else catalog.delete(label);
    }
    for(const key of ['from','to']){
      const old=$(key).value;
      const opts=[...catalog.keys()].sort().map(v=>new Option(v,v));
      if(!laptop&&key==='from')opts.unshift(new Option('My location','gps'));
      if(startPin)opts.unshift(new Option('Start pin','startPin'));
      if(endPin)opts.unshift(new Option(endPin.name||'Destination pin','endPin'));
      if(!laptop)opts.unshift(new Option(key==='from'?'Select starting point':'Select destination',''));
      $(key).replaceChildren(...opts);
      $(key).value=old&&opts.some(o=>o.value===old)?old:laptop?samples[key==='from'?0:1]:key==='from'&&fix?'gps':'';
    }
 }
 function resolve(key){return key==='gps'?fix:key==='startPin'?startPin:key==='endPin'?endPin:catalog.get(key)}
 let lookup,edit=0,delay,expires,until=0,selected,choices=[],step='',draft='',prompt='',offset=0,prior;
 const field=$('search'),matches=$('matches');
 const normalize=s=>s.trim().toLowerCase().replace(/\s+/g,' ');
 const alias=q=>({'la':'los angeles','l a':'los angeles','big bear':'big bear lake','l a x':'lax','u c riverside':'uc riverside'})[q]||q;
 function disarm(){
    clearTimeout(expires);until=0;host.dictate?.(false);
 }
 function tell(text,spoken,brief=''){
    set('result',text);
    // The four numbered choices are already visible. Speak their full names
    // without forcing a paragraph of dictation into the action bar.
    $('result').classList.toggle('nx-brief',!!brief);
    $('result').dataset.brief=brief;
    $('cancel').hidden=!field.value&&!step;
    if(!spoken)return;
    prompt=text;until=performance.now()+30000;
    host.dictate?.(true);clearTimeout(expires);expires=setTimeout(disarm,30000);
    // Read ZIP codes as separate digits, preserving the compact display.
    host.reply?.(text.replace(/, (\d{5})\b/g,(_,zip)=>', ZIP '+zip.split('').join(' ')));
 }
 function resetEntry(){
    ++edit;clearTimeout(delay);disarm();cancelPlan();
    if(prior){
      endPin=prior.pin;menus();$('from').value=prior.from;$('to').value=prior.to;prior=null;
    }
    selected=null;step=draft=prompt='';choices=[];offset=0;
    $('selection').hidden=$('confirm').hidden=$('more').hidden=true;matches.hidden=true;matches.replaceChildren();
    $('result').classList.remove('nx-brief');
 }
 function advanced(on){
    $('advanced').hidden=!on;
    drawer.classList.toggle('nx-planning',on);
    set('title',on?'Route options':'Destination');set('toggle',on?'Search':'Route options');
    $('more').hidden=on||choices.length<=4;
    $('cancel').hidden=on||!field.value&&!step;
    $('result').classList.remove('nx-brief');
    $('route-tools').hidden=!route;
    if(route)set('route-name',planName);
    if(on&&fix&&!$('from').value)$('from').value='gps';
    $('options').setAttribute('aria-expanded',String(on));
    if(on){clearTimeout(delay);matches.hidden=true;field.blur();$('selection').hidden=$('confirm').hidden=true;disarm();++edit}

 }
 function showDrawer(on){
    resetTouches();pick='to';field.blur();resetEntry();field.value='';
    drawer.hidden=!on;document.body.classList.toggle('nav-entering',on);
    if(on){
       host.pause?.();menus();$('pin-save').hidden=!lastPin||!host.savePin;
       advanced(false);void search('');
    }else{request++;$('go').disabled=false}
 }
 function choose(p,spoken){
    if(p.duplicate){
       tell('Multiple map points for '+p.name+'. Choose a map pin or try another destination.',spoken);return;
    }
    prior??={pin:endPin,from:$('from').value,to:$('to').value};
    if(p.key)$('to').value=p.key;
    else{endPin=p;menus();$('to').value='endPin'}
    selected=p;step='confirm';matches.hidden=$('more').hidden=true;field.value=p.name;field.blur();
    $('selection').hidden=$('confirm').hidden=false;set('confirm',fix?'Start route':'Choose start');
    set('origin-label',fix?'My location':'Choose a starting point');
    set('dest-label',p.name);
    if(!fix&&!laptop)$('from').value='';
    tell(p.name+(fix?'. Say confirm or cancel.':'. No live position. Preview only. Choose a start or say “Preview from Riverside”.'),spoken,fix?'Check your destination':'Choose a start for a preview');
 }
 async function confirm(origin,spoken){
    if(!selected||$('go').disabled)return;
    gpsTick();
    if(!origin&&!fix){
       advanced(true);
       tell('Preview only. Select a start or say preview from, then a city.',spoken);return;
    }
    const id=edit;
    if(await plan(origin||'gps',selected.key||'endPin',!!origin)){
       if(spoken)host.reply?.((origin?'Preview from '+origin+' to ':'Route to ')+planName+'.');
    }else if(edit===id&&spoken)tell($('result').textContent,true);
 }
 function list(spoken){
    const batch=choices.slice(offset,offset+4);
    matches.replaceChildren();matches.hidden=false;
    for(const p of batch){
      const b=document.createElement('button');b.type='button';
      b.textContent=p.name+(p.duplicate?' · multiple pins':'');
      b.onclick=()=>choose(p,true);matches.append(b);
    }
    $('more').hidden=choices.length<=4;
    $('more').onclick=()=>{offset=offset+4>=choices.length?0:offset+4;list(spoken)};
    if(choices.length>4)set('more','More · '+(1+offset/4)+'/'+Math.ceil(choices.length/4)+' ›');
    if(spoken){
       step='pick';
       tell(batch.map((p,i)=>(i+1)+'. '+p.name).join('. ')+'. Say a number'+(choices.length>4?', next':'')+' or cancel.',true,'Choose a result or say its number');
    }
 }
 async function search(query,spoken=false){
    resetEntry();advanced(false);
    const id=edit,key=alias(normalize(query));
    if(!key){
       if(spoken){step='full';tell('Say the address with city, a saved place, or guided entry.',true);return}
       const quick=['Home','Work','Grocery','Regular stop','LAX','Riverside','Los Angeles','Big Bear Lake','Santa Monica'];
       choices=quick.filter(n=>catalog.has(n)).map(name=>({name,key:name})).slice(0,4);
       list(false);tell('Quick destinations',false);return;
    }
    const parsed=houseNumber(key);
    if(parsed){
       if(!parsed.rest){step='street';draft=String(parsed.number);tell('Say the street name, including direction and suffix.',spoken);return}
       tell('Searching offline addresses…',false);
       try{
          let results;
          if(worker)results=await job('address',{query:key});
          else{
            lookup??=Promise.resolve(readAsset('addresses')).then(unpackAddresses).catch(e=>{lookup=null;throw e});
            results=(await lookup)(key);
          }
          if(id!==edit)return;
          const unique=new Map();
          for(const p of results){
             if(unique.has(p.name))unique.get(p.name).duplicate=true;else unique.set(p.name,p);
          }
          choices=[...unique.values()];
       }catch{if(id===edit)tell('Address index unavailable. Try a city or map pin.',spoken);return}
    }else{
       choices=[...catalog.keys()].filter(n=>normalize(n).includes(key))
        .sort((a,b)=>Number(!normalize(a).startsWith(key))-Number(!normalize(b).startsWith(key))||a.localeCompare(b))
        .map(name=>({name,key:name}));
    }
    if(!choices.length){step='full';tell('No offline match. Try the full street and city, a saved place or a map pin.',spoken);return}
    if(spoken&&(choices.length===1||normalize(choices[0].name)===key)){choose(choices[0],true);return}
    tell(choices.length===1?'Select destination':choices.length+' matches · Choose a destination',false);list(spoken);
 }
 function dialog(cmd,addressed,dictation=false){
    if(root.hidden)return false;
    const active=until>performance.now()&&!drawer.hidden;
    if(!active&&!addressed)return false;
    if(!dictation&&['back to bridge','return to bridge'].includes(cmd)){$('exit').click();return true}
    if(drawer.hidden)return false;
    if(!dictation){
       if(['cancel','cancel destination','back to map','back to maps'].includes(cmd)){showDrawer(false);host.reply?.('Back to map.');return true}
       if(['repeat','repeat that'].includes(cmd)&&prompt){tell(prompt,true);return true}
       if(['correct','correction','start over','try again','guided entry','enter address'].includes(cmd)){
          field.value='';resetEntry();advanced(false);step='number';tell('What is the house number?',true);return true;
       }
       if(['confirm','start route'].includes(cmd)&&selected){void confirm(step==='preview'?$('from').value:null,true);return true}
       if(cmd==='next'&&step==='pick'){offset=offset+4>=choices.length?0:offset+4;list(true);return true}
       if(['one','two','three','four','first','second','third','fourth'].includes(cmd)&&step==='pick'){
          const p=choices[offset+['one','two','three','four','first','second','third','fourth'].indexOf(cmd)%4];
          if(p)choose(p,true);else tell('Choose a listed number.',true);return true;
       }
       if(step==='zip'&&['skip','no zip','skip zip'].includes(cmd)){void search(draft,true);return true}
    }
    if(selected&&cmd.startsWith('preview from ')){
       const key=alias(normalize(cmd.slice(13)));
       const origin=[...catalog.keys()].find(n=>normalize(n)===key);
       if(!origin)tell('Unknown start. Say preview from, then a city.',true);
       else if(dictation){$('from').value=origin;advanced(true);step='preview';tell('Preview from '+origin+' to '+selected.name+'? Say confirm.',true)}
       else void confirm(origin,true);
       return true;
    }
    if(!dictation&&!(step==='number'&&['one','two','three','four'].includes(cmd)))return false;
    if(step==='confirm'&&dictation&&!houseNumber(cmd))return true;
    if(step==='number'){
       const n=houseNumber(cmd);
       if(!n||n.rest){tell('Say just the house number.',true);return true}
       draft=String(n.number);step='street';tell('What street, including direction and suffix?',true);
    }else if(step==='street'){
       draft+=' '+cmd;step='city';tell('Which city?',true);
    }else if(step==='city'){
       draft+=' '+cmd;step='zip';tell('Say the five digit ZIP code, or skip.',true);
    }else if(step==='zip'){
       const zip=postalCode(cmd);
       if(!zip){tell('Five digits, or say skip.',true);return true}
       draft+=' '+zip;void search(draft,true);return true;
    }else{field.value=cmd;void search(cmd,true);return true}
    field.value=draft;return true;
 }
 field.oninput=()=>{
    resetEntry();advanced(false);set('result','Searching…');
    delay=setTimeout(()=>search(field.value),160);
 };
 field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void search(field.value,true)}};
 $('options').onclick=()=>{
    if($('advanced').hidden){
       advanced(true);set('result',fix?'Choose a start and destination':'Preview only · Select a starting location');
    }else{
       field.value='';void search('');
    }
 };
 $('talk').onclick=()=>{field.blur();void search('');step='full';until=performance.now()+30000;host.dictate?.(true);expires=setTimeout(disarm,30000);host.mic?.(msg=>set('result',msg))};
 $('clear').onclick=()=>{field.value='';void search('');field.focus()};
 $('cancel').onclick=()=>{field.value='';field.blur();void search('')};
 $('confirm').onclick=()=>void confirm(null,false);
 document.addEventListener('visibilitychange',()=>{if(document.hidden){resetTouches();disarm();++edit;cancelPlan()}});

 function orient(three,reset=true){
   view.three=three;
   $('three').setAttribute('aria-pressed',String(three));$('two').setAttribute('aria-pressed',String(!three));
   if(reset){following=true;view.scale=three?1:.46;view.centered=false;}
   redraw();
 }
 function near(){
    if(!route)return null;
    const p=route.sample(d),action=route.turns.find(t=>t.d>d+4)??route.turns.at(-1);
    return {p,action,heading:bearing(route.sample(d-12),route.sample(d+28))};
 }
 function redraw(){
    if(root.hidden||!ready)return;
    const s=near(),p=s?.p??current;
    const showRoute=route&&(!drive||!lost);
    if(following&&p){
       view.x=p.x;view.y=p.y;view.heading=s?s.heading:bearingNow;
    }
    if(worker||terrain?.cache){
       const {width,height}=world.getBoundingClientRect();if(!width||!height)return;
       const ratio=devicePixelRatio||1;
       const key=[width,height,ratio,view.x,view.y,view.scale,view.three,view.heading,view.centered,view.preview,d,s?.action?.d,s?.action?.kind].join('|');
       queued={key,rect:{width,height,ratio},view:{...view},route:showRoute?route:null,d,action:s?.action};
       void drawNext();
    }else{
       projected=paint(world,net,terrain,view,showRoute?route:null,d,s?.action);
       if(!projected)return;
       revealPreview();
    }
    ship.hidden=!p||!following||lost;
    $('north').setAttribute('transform','rotate('+(-view.heading*180/Math.PI)+' 95 95)');
    const cue=showRoute?s.action:null;
    const atEnd=showRoute&&route.length-d<15;
    const dir=atEnd?'Arrive':cue?.kind??'Straight';
    $('direction').setAttribute('d',arrow[dir]||arrow.Right);
    $('direction').setAttribute('transform',cue&&cue.turn<0&&dir!=='U-turn'?'translate(136 0) scale(-1 1)':'');
    $('direction').parentElement.style.visibility=cue?'visible':'hidden';
    const gap=cue?cue.d-d:0;
    const label=lost?status:atEnd?'Destination':cue?.road??(fix?'My location':'Find a destination');
    const distance=lost?'RD01':atEnd?'0 ft':cue?fmt(gap):'SoCal';
    set('distance',distance);$('distance').style.fontSize=(distance.length>7?61:76)+'em';
    set('road',label);$('road').className=label.length>20?'longer':label.length>14?'long':'';
    const speed=showRoute&&limit(s.p.t);
    $('mph').parentElement.hidden=!speed||drive;
    set('mph',speed||'');
    const sec=showRoute?Math.max(0,route.seconds-s.p.sec):0;
    set('eta',showRoute?when(sec):'RD01');
    const summary=showRoute?minutes(sec)+'  ·  '+miles(route.length-d).toFixed(1)+' mi':'Route planner';
    set('total',summary);$('total').className=summary.length>17?'long':'';
    set('mode',laptop?'SIMULATION':lost?(status==='Off route'?'OFF ROUTE':'LOCATION LOST'):drive?'LOCATION · ESTIMATE':route?'PREVIEW':fix?'LOCATION':'OFFLINE MAP');
    locationControl();
    $('route-tools').hidden=!route;
    for(const id of ['end','show','follow'])$(id).disabled=!route;
    $('waves').style.display=host.sound?.()===false?'none':'';
    host.change?.({d,route,dest:planName,drive,lost});
 }
 // Without a fix, open on the coast to Big Bear corridor. Only "Whole
 // region" zooms far enough out to letterbox the square offline pack.
 function corridor(){
   centerOnFix=true;
   const w=world.clientWidth*1024/world.clientHeight;
   view.scale=Math.max(w/225000,.0069);
   view.x=117810;view.y=79000;view.heading=0;view.centered=true;
   following=false;orient(false,false);
 }
 function fit(all=false){
   centerOnFix=false;
   let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
   for(const p of all?cities:route?.path||cities){
      left=Math.min(p.x,left);right=Math.max(p.x,right);top=Math.min(p.y,top);bottom=Math.max(p.y,bottom);
   }
   const w=world.clientWidth*1024/world.clientHeight;
   view.x=(left+right)/2;view.y=(top+bottom)/2;
   view.heading=0;view.centered=true;following=false;
   view.scale=Math.min((w-420)/Math.max(1,right-left),515/Math.max(1,bottom-top),1.2);
   if(all){view.x=114000;view.y=115000;view.scale=Math.min((w-500)/235620,605/235320)}
   orient(false,false);
 }
 function plan(a,b,showAll=false){
    if(!ready){set('result','Loading map…');return false;}
    const A=resolve(a),B=resolve(b);
    if(!inside(A)||!inside(B)){
       set('result',a==='gps'?'Waiting for a fresh location inside the map. Choose a starting place for a preview.':'Choose points inside the regional pack.');
       return false;
    }
    $('result').classList.remove('nx-brief');
    const id=++request;
    if(!worker)return finishPlan(net.route(A,B),a,b,B,showAll);
    $('go').disabled=true;set('result','Calculating route…');
    return job('route',{a:A,b:B}).then(value=>{
      if(id!==request||root.hidden)return false;
      if(a==='gps'&&(!fix||dist(A,fix)>80)){
        set('result','Position changed. Check your start and try again.');return false;
      }
      return finishPlan(value&&describe(value.path,null,value.turns),a,b,B,showAll);
    }).catch(()=>{if(id===request)set('result','Route unavailable. Try again.');return false})
      .finally(()=>{if(id===request)$('go').disabled=false});
 }
 function finishPlan(r,a,b,B,showAll){
    if(!r){
       set('result','No connected route found. Choose distinct points near public roads.');return false;
    }
    guidance=new Guidance();goal={...B};
    host.pause?.();route=r;planName=B.name||'Map pin';
    prior=null;
    drive=a==='gps';lost=false;d=0;current=null;
    host.navigationActive?.(!root.hidden||drive,drive);
    $('from').value=a;$('to').value=b;
    set('result',planName+' · '+miles(r.length).toFixed(1)+' mi · about '+minutes(r.seconds));
    showDrawer(false);
    if(drive)orient(true);else if(showAll)fit();else orient(view.three);
    host.planned?.(planName);
    return true;
 }
 function stop(){
    request++;$('go').disabled=false;goal=null;
    host.navigationActive?.(!root.hidden,false);
    host.pause?.();route=null;d=0;drive=false;lost=false;planName='';current=fix;
    set('result','Select two places or choose a point on the map.');
    if(fix)orient(false);else corridor();
    if(root.hidden&&!laptop)release();
 }
 async function reroute(start){
    if(replanning||!goal||!drive||!ready||!drawer.hidden||$('go').disabled)return;
    const id=request,original=route;
    replanning=true;
    try{
       const data=worker?await job('route',{a:start,b:goal}):net.route(start,goal);
       if(!data||request!==id||route!==original||!drive||!lost||!fix||
           !drawer.hidden||dist(start,fix)>80||status!=='Off route')return;
       const next=worker?describe(data.path,null,data.turns):data;
       if(dist(next.path[0],fix)>100)return;
       route=next;d=0;lost=false;guidance=new Guidance();
       guidance.nextRetry=performance.now()+15000;
       host.guide?.('Route updated.');redraw();
    }catch{if(request===id&&lost&&!root.hidden)toast('Could not update route. Retrying soon.')}
    finally{replanning=false}
 }
 function gpsTick(){
   if(laptop||!ready&&!drive||root.hidden&&!drive)return;
   if(!root.hidden)locationControl();
   const fresh=host.fix?.(),next=fromTablet(fresh);
   if(selected&&step==='confirm'&&!drawer.hidden){
      set('confirm',inside(next)?'Start route':'Choose start');
      set('origin-label',inside(next)?'My location':'Choose a starting point');
      if(inside(next)!==!!fix&&!$('confirm').hidden){
         prompt=selected.name+(inside(next)?'. Say confirm or cancel.':'. No live position. Preview only. Choose a start.');
         set('result',prompt);$('result').dataset.brief=inside(next)?'Check your destination':'Choose a start for a preview';
      }
   }
   if(!inside(next)||!(fresh.precision>=0&&fresh.precision<=40&&fresh.age>=0&&fresh.age<=8000)){
     guidance.pause();
     if(!fix&&(!drive||lost))return;
     if(!route&&following)centerOnFix=true;
     fix=current=null;lastStamp=null;lastMotion=null;
     if(drive){lost=true;status=next&&!inside(next)?'Outside region':'Location lost'}
     redraw();return;
   }
   if(fresh.stamp===lastStamp)return;
   lastStamp=fresh.stamp;fix=next;
   if(!route){
      if(lastMotion&&dist(lastMotion,fix)>18){bearingNow=bearing(lastMotion,fix);lastMotion=fix;}
      lastMotion??=fix;current=fix;
      if(centerOnFix&&!drag){centerOnFix=false;orient(false)}
      // Keep the raw fix and freshness current. Only suppress tiny stationary
      // changes to a following view. Compare to the last drawn center to allow drift.
      else if(!following||!(fresh.speed>=0&&fresh.speed<.5&&Number.isFinite(fresh.speed))||
              dist(view,fix)>Math.min(3,(fresh.precision||6)/2))redraw();
      return;
   }
   if(!drive)return;
   const hit=guidance.match(route,d,fix,fresh,performance.now());
   lost=hit.lost;
   if(lost){
     status=hit.status;
     if(hit.retry)void reroute(fix);
   }else{
     d=hit.d;
     if(drawer.hidden&&host.sound?.()!==false)guidance.cue(near()?.action,d,fresh.speed,host.guide);
   }
   redraw();
 }
 async function open(trip,query){
    clearTimeout(releaseTimer);
    const id=++loadingId;showDrawer(false);
    root.hidden=false;document.body.classList.add('nav-open');
    host.navigationActive?.(true,drive);
    try{
       load??=loadPack();
       await load;
    }catch(e){
       load=null;set('road','Pack unavailable');toast('Could not load offline maps.');console.error(e);return;
    }
    if(root.hidden||id!==loadingId)return;
    gpsTick();menus();
    if(trip&&trip.to&&inside(fromTablet(trip.to))){
       endPin={...fromTablet(trip.to),name:trip.name};
       if(trip.from)startPin=fromTablet(trip.from);
       menus();
       if(!await plan(trip.from?'startPin':'gps','endPin',!!trip.from)&&!root.hidden&&id===loadingId) {
          if(!route&&!fix)corridor();else redraw();
          toast('Choose Destination to set a starting place.');
       }
    }else if(laptop&&!route)plan(...samples);
    else if(!route&&!fix)corridor();
    else if(!route&&fix){centerOnFix=false;orient(false)}
    else redraw();
    if(query!=null&&!root.hidden&&id===loadingId){
      showDrawer(true);
      if(query==='guided entry')dialog(query,true);
      else{$('search').value=query;search(query,true)}
    }
 }
 function close(){
    resetTouches();clearTimeout(settle);view.preview=false;lastInput=-Infinity;
    loadingId++;showDrawer(false);queued=null;
    root.hidden=true;document.body.classList.remove('nav-open');drag=null;host.pause?.();
    if(!drive)host.navigationActive?.(false);
    clearTimeout(releaseTimer);
    if(!laptop)releaseTimer=setTimeout(async()=>{
      try{await load}catch{}
      if(root.hidden&&!drive)release();
    },15000);
 }
 // Keep the keyboard closed for voice, saved places and city selection.
 $('open').onclick=()=>showDrawer(true);
 $('trip').onclick=()=>{showDrawer(true);if(route)$('options').click()};
 $('back').onclick=()=>showDrawer(false);
 $('trips').hidden=!host.trips;
 $('trips').onclick=()=>{close();host.trips?.()};
 $('exit').hidden=$('close').hidden=laptop;$('local').hidden=laptop;
 $('close').onclick=$('exit').onclick=()=>{close();host.exit()};
 $('local').onclick=()=>{close();host.local()};
 $('next').onclick=()=>route?fit():showDrawer(true);
 $('swap').onclick=()=>{
    if($('from').value==='gps'){set('result','Choose a named origin before swapping.');return}
    const temp=$('from').value;$('from').value=$('to').value;$('to').value=temp;
 };
 for(const key of ['home','work'])$(key).onclick=()=>{
    if(!host.savePin||!lastPin)return;
    const result=host.savePin(key,toTablet(lastPin));
    set('result',result==='OK'?'Saved '+(key==='home'?'Home':'Work')+' on this tablet.':result);
    if(result==='OK')menus();
 };
 function cancelPlan(){
    if(!$('go').disabled)return;
    request++;$('go').disabled=false;set('result','Select Plan route to use the new destination.');
 }
 $('from').onchange=$('to').onchange=cancelPlan;
 $('search').addEventListener('input',cancelPlan);
 $('swap').addEventListener('click',cancelPlan);
 $('go').onclick=()=>plan($('from').value,$('to').value,true);
 $('show').onclick=()=>{showDrawer(false);fit()};
 $('region').onclick=()=>{showDrawer(false);fit(true)};
 $('end').onclick=()=>{stop();$('route-tools').hidden=true;set('result','Route ended. Choose a new destination.')};
 $('follow').onclick=$('orient').onclick=()=>{
    showDrawer(false);
    if(!fix&&!route){centerOnFix=true;toast('Waiting for a fresh location.');return}
    orient(view.three);
 };
 $('two').onclick=()=>orient(false);$('three').onclick=()=>orient(true);
 $('mic').onclick=()=>host.mic?.(toast);
 $('sound').onclick=()=>{host.toggle?.(toast);redraw()};
 let lastInput=-Infinity,settle;
 function interacting(){
    const now=performance.now();
    if(now-lastInput<180||drag?.moved){
       view.preview=true;clearTimeout(settle);
       settle=setTimeout(()=>{view.preview=false;redraw()},160);
    }
    lastInput=now;
 }
 function zoom(n){
    interacting();
    centerOnFix=false;
    if(view.three&&view.scale*n<.3){fit(!route);return}
    view.scale=bound(view.scale*n,view.three?.3:.0023,view.three?3:5);
    redraw();
 }
 $('in').onclick=()=>zoom(1.55);$('out').onclick=()=>zoom(1/1.55);
 for(const [suffix,key] of [['a','from'],['b','to']])$('pick-'+suffix).onclick=()=>{
    prior=null;showDrawer(false);pick=key;toast('Tap the map for your '+(key==='from'?'start':'destination'));
 };
 world.onwheel=e=>{e.preventDefault();zoom(e.deltaY>0?.78:1.28)};
 // Snapshot the gesture from the live view. The worker can still be painting
 // an older scale when the second finger arrives or one finger lifts.
 const pointers=new Map();
 let gestureFrame=0;
 function resetTouches(){
    pointers.clear();drag=null;
    if(gestureFrame){cancelAnimationFrame(gestureFrame);gestureFrame=0}
 }
 function position(e,b){
    return {x:(e.clientX-b.left)*1024/b.height,y:(e.clientY-b.top)*1024/b.height};
 }
 function contact(){
    const [a,b]=pointers.values();
    return !b?{...a,span:0}:{x:(a.x+b.x)/2,y:(a.y+b.y)/2,span:Math.max(1,dist(a,b))};
 }
 function startGesture(moved){
    const box=world.getBoundingClientRect(),width=box.width*1024/box.height;
    const at=contact(),geo=projection(view,width);
    const anchor=geo.inverse(at.x,Math.max(geo.top,at.y));
    drag={box,width,at,anchor,scale:view.scale,moved};
 }
 world.onpointerdown=e=>{
    if(!projected||!drawer.hidden||pointers.size>=2||e.button!==0)return;
    host.pause?.();world.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,position(e,world.getBoundingClientRect()));
    startGesture(pointers.size>1);
 };
 world.onpointermove=e=>{
    if(!drag||!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,position(e,drag.box));
    const at=contact();
    if(!drag.moved&&dist(at,drag.at)*drag.box.height/1024<7)return;
    centerOnFix=false;drag.moved=true;following=false;interacting();
    if(drag.at.span){
       view.scale=bound(drag.scale*at.span/drag.at.span,view.three?.3:.0023,view.three?3:5);
    }
    // In 3D the distance represented by a pixel depends on depth.
    const geo=projection(view,drag.width),under=geo.inverse(at.x,Math.max(geo.top,at.y));
    view.x=bound(view.x+drag.anchor.x-under.x,0,235619);
    view.y=bound(view.y+drag.anchor.y-under.y,0,235319);
    if(!gestureFrame)gestureFrame=requestAnimationFrame(()=>{gestureFrame=0;redraw()});
 };
 world.onpointercancel=world.onlostpointercapture=e=>{
    if(pointers.has(e.pointerId))resetTouches();
 };
 world.onpointerup=async e=>{
    if(!drag||!pointers.delete(e.pointerId))return;
    if(pointers.size){startGesture(true);return}
    const tap=!drag.moved,at=position(e,drag.box);drag=null;
    if(!tap||!projected)return;
    const p=projected.geo.inverse(at.x,at.y);
    const id=++request;
    let valid=false;
    try{valid=inside(p)&&(worker?await job('pin',{p}):net.snap(p)>=0)}catch{return}
    if(root.hidden||id!==request)return;
    if(!valid){toast('Choose a point closer to a mapped road');return}
    lastPin=p;
    if(pick==='from')startPin=p;else endPin=p;
    const start=pick==='from';
    showDrawer(true);advanced(true);$(start?'from':'to').value=start?'startPin':'endPin';
    set('result',start?'Start pin selected.':'Destination pin selected.');
 };
 window.addEventListener('resize',()=>{resetTouches();redraw()});
 if(!laptop)setInterval(()=>{if(!document.hidden)gpsTick()},1000);
 return {open,close,dialog,plan,stop,fit,orient,redraw,active:()=>!root.hidden,get route(){return route},get d(){return d},
   summary:()=>{
     if(!route)return null;
     const {action,p}=near(),secs=Math.max(0,route.seconds-p.sec);
     const base={name:planName,miles:miles(route.length-d),lost,drive};
     if(lost)return base;
     const distance=fmt(Math.max(0,action.d-d)),road=action.kind==='Arrive'?planName:action.road;
     const direction=action.kind==='Right'?'Turn right':action.kind==='Left'?'Turn left':action.kind;
     return {...base,distance,road,eta:when(secs),duration:minutes(secs),kind:action.kind,
       turn:action.turn,instruction:drive?(action.kind==='Arrive'?'Destination in '+distance+'.':direction+' · '+road+' in '+distance+'.'):null};
   },
   seek:m=>{if(laptop&&route){d=bound(m,0,route.length);following=true;redraw()}},
   get view(){return view},get ready(){return ready}};
}
