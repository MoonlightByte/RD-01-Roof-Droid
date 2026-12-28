// Presentation only. No network requests or motor commands.
const $=id=>document.getElementById(id)
const set=(id,text)=>{const el=$(id);if(el.textContent!==text)el.textContent=text}
const samples=[]
let sampleAt=-Infinity,linkAt=-Infinity
export function eyeMode(report){
 if(!report)return 'offline'
 const {mode:m,companion:c}=report
 if(m?.value==='under_way'&&m?.source==='car')return 'drive'
 if(m?.alert||c?.mode==='sentry'||m?.value==='asleep')return 'sentry'
 if(c?.mode==='desk')return 'desk'
 if(m?.value==='parked'||c?.mode==='parked'&&m?.source!=='car')return 'park'
 return m?.value==='under_way'||c?.mode==='driving'?'drive':'offline'
}
// Same steps as the rotation strip. Only the illustrated face is limited to 30 degrees.
export function portraitFrame(d,frame){
 const delta=Math.max(-12,Math.min(12,frame>72?frame-144:frame)),n=12+delta,r=delta*Math.PI/72
 d.style.backgroundPosition=`${n%5*25}% ${Math.floor(n/5)*25}%`
 d.style.setProperty('--x',(50+27.73*Math.sin(r))+'%')
 d.style.setProperty('--y',(30.1+12.2*Math.cos(r))+'%')
}
function face(code){
 if($('aft').dataset.eye!==code)$('aft').dataset.eye=code
 set('eye-tag',({sentry:'Sentry',desk:'Desk',park:'Parked',drive:'Driving',offline:'Offline'})[code])
}
export function resetDeck(){
 face('offline')
 set('cam-direction','No heading')
 set('pilot-link','No link')
 samples.length=0;sampleAt=linkAt=-Infinity
 $('pi-line').removeAttribute('points')
}
export function updateDeck(r,heading,rtt,link=false){
 face(eyeMode(r))
 set('cam-direction',heading||'Unverified')
 const car=r.car
 const soc=car?.soc_pct,age=car?.age?.soc
 const fresh=Number.isFinite(age)&&age>=0&&age+rtt<=45000&&Number.isFinite(soc)&&soc>=0&&soc<=100
 set('pilot-link',car?.paused?'Paused':car?.link==='ok'?
    (fresh?'EV '+Math.round(soc)+'%':'Connected'):car?.link==='car_asleep'?'Asleep':
    !car?.fitted?'No adapter':car.link==='no_dongle'?'Link lost':'Connecting')
 const now=performance.now()
 if(link){
   set('aux-title','LINK')
   // One new figure a second. A figure that changes at every report repaints the screen each time.
   if(now-linkAt>=1000||!$('b-target').textContent.endsWith(' ms')){linkAt=now;set('b-target',Math.round(rtt)+' ms')}
 }
 if(now-sampleAt>=1000){
   sampleAt=now
   const t=r.host?.cpu_temp_c
   if(Number.isFinite(t)){samples.push(t);if(samples.length>60)samples.shift()}
   else samples.length=0
   const lo=Math.min(...samples)-1,hi=Math.max(...samples)+1
   $('pi-line').setAttribute('points',samples.map((v,i)=>`${i*300/59},${54-(v-lo)*48/(hi-lo)}`).join(' '))
 }
}
function graticule(el){
 const ns='http://www.w3.org/2000/svg'
 const g=document.createElementNS(ns,'g')
 g.setAttribute('class','scope-grid')
 const path=document.createElementNS(ns,'path')
 const points=[]
 for(let i=0;i<120;i++){
   const r=i*Math.PI/60,x=Math.sin(r),y=-Math.cos(r),a=i%5?202:194
   points.push(`M${x*a} ${y*a}L${x*208} ${y*208}`)
 }
 path.setAttribute('d',points.join(' '));g.append(path)
 for(const radius of [68,132,188,212]){
   const circle=document.createElementNS(ns,'circle')
   circle.setAttribute('r',radius);g.append(circle)
 }
 el.prepend(g)
}
function button(label,action){
 const b=document.createElement('button')
 b.type='button';b.textContent=label;b.onclick=action
 return b
}
function sheets(){
 const health=$('p-health'),events=health.querySelector('.events-row')
 const open=key=>{
   health.dataset.detail=key
   $('system-sheet').hidden=key!=='system'
   $('circuit-sheet').hidden=key!=='circuit'
   for(const b of health.querySelectorAll('.health-switch button'))b.classList.toggle('chosen',b.dataset.detail===key)
 }
 const strip=document.createElement('div')
 strip.className='health-switch'
 for(const [key,title] of [['main','Overview'],['circuit','Circuit check'],['system','System check'],['log','Event log'],['faults','Fault details']]){
    const b=key==='system'?$('system-detail'):button(title,()=>open(key))
    b.dataset.detail=key;b.textContent=title
    if(key==='circuit')b.id='circuit-tab'
    if(key==='system')b.addEventListener('click',()=>open('system'))
    strip.append(b)
 }
 $('close-check').addEventListener('click',()=>open('main'))
 health.prepend(strip)
 health.querySelector('.tile').before(Object.assign(document.createElement('h2'),{className:'akicker',textContent:'Temperatures'}))
 open('main')
}
export function installDeck(go){
 $('vision-expand').onclick=()=>{
    const full=$('p-vision').classList.toggle('expanded')
    set('vision-expand',full?'Back to Vision':'Expand')
 }
 graticule($('dial'));graticule($('around'))
 $('around').setAttribute('viewBox','-312 -261 624 522')
 $('flight-camera').append($('map-toggle'))
 $('pilot-actions').append($('door'))
 $('behavior-panel').querySelector('.behavior-readout').classList.add('speaker-panel')
 $('p-link').querySelector('.topo').setAttribute('aria-label','Connection path')
 $('trip-title').closest('.apad').classList.add('trip-card')
 resetDeck()
 sheets()
}

