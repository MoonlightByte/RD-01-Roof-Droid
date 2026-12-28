// Local drive-through harness. Position is integrated using the route's estimated segment times.
const el=id=>document.getElementById(id);
const examples=[
 ['Riverside','UC Riverside'],['Los Angeles','Big Bear Lake'],['Big Bear Lake','Santa Monica'],
 ['Riverside','Huntington Beach'],['Los Angeles','Malibu'],['Santa Monica','Hollywood'],
 ['Long Beach','Newport Beach'],['Laguna Beach','San Diego'],['Riverside','Lake Arrowhead'],
 ['San Bernardino','Big Bear Lake'],['Corona','Los Angeles'],['Temecula','Oceanside']
];
examples.forEach(([a,b],i)=>el('trip-list').add(new Option(a+' → '+b,i)));
el('trip-list').add(new Option('Custom route','custom'));
let playing=false,lastAt=0,muted=false,lastCue='';
function pause(){playing=false;el('playback').textContent='▶ Play'}
function change({route,d}){
 el('playback').disabled=el('scrub').disabled=!route;
 el('scrub').value=route?d*10000/route.length:0;
 el('progress').textContent=route?miles(d).toFixed(1)+' / '+miles(route.length).toFixed(1)+' mi':'No route';
 if(playing&&route&&!muted){
   const turn=route.turns.find(t=>t.d>=d);
   if(turn&&turn.d-d<160&&turn.d!==lastCue){
     lastCue=turn.d;
     if('speechSynthesis' in window){
        speechSynthesis.cancel();
        speechSynthesis.speak(new SpeechSynthesisUtterance(turn.kind==='Arrive'?'End of preview.':turn.kind+' onto '+turn.road));
     }
   }
 }
}
const hud=navigatorHUD({laptop:true,pause,change,sound:()=>!muted,
 read:key=>packs[key],
 mic:show=>show('Laptop replay · microphone off'),
 toggle:show=>{muted=!muted;if(muted)window.speechSynthesis?.cancel();show(muted?'Replay muted':'Replay sound on')},
 planned:()=>{lastCue='';el('trip-list').value=examples.findIndex(([a,b])=>a===el('nx-from').value&&b===el('nx-to').value);if(el('trip-list').selectedIndex<0)el('trip-list').value='custom'}
});
function play(){
 if(!hud.route)return;
 if(playing){pause();return}
 if(hud.d>=hud.route.length)hud.seek(0);
 hud.orient(hud.view.three);playing=true;lastAt=performance.now();el('playback').textContent='Ⅱ Pause';
}
function animate(at){
 if(playing&&!document.hidden&&at-lastAt>=49){
   const r=hud.route,t=r.sample(hud.d).sec+Math.min(.5,(at-lastAt)/1000)*Number(el('pace').value);lastAt=at;
   let lo=0,hi=r.path.length-1;
   while(lo+1<hi){const k=(lo+hi)>>1;if(r.path[k].sec<=t)lo=k;else hi=k}
   const a=r.path[lo],b=r.path[hi];
   hud.seek(a.d+(b.d-a.d)*(t-a.sec)/(b.sec-a.sec||1));
   if(t>=r.seconds)pause();
 }
 requestAnimationFrame(animate);
}
el('trip-list').onchange=()=>{
 pause();
 const pair=examples[el('trip-list').value];if(!pair||!hud.plan(...pair))el('nx-open').click();
};
el('scrub').oninput=()=>{
 pause();
 if(!hud.route)return;
 // Reframing repaints the timeline with the old position.
 const target=hud.route.length*Number(el('scrub').value)/10000;
 if(hud.view.centered)hud.orient(false);
 hud.seek(target);
};
el('plan').onclick=()=>el('nx-open').click();
el('playback').onclick=play;
el('restart').onclick=()=>{pause();lastCue='';hud.orient(hud.view.three);hud.seek(0)};
el('whole').onclick=()=>{pause();hud.fit()};
el('expand').onclick=()=>{document.body.classList.toggle('immersive');hud.redraw()};
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){
    if(!el('nx-drawer').hidden)el('nx-close').click();
    else if(document.body.classList.contains('immersive'))el('expand').click();
    return;
 }
 if(e.target.tagName==='SELECT'||!el('nx-drawer').hidden)return;
 if(e.code==='Space'){e.preventDefault();play()}
 if(e.key==='2')hud.orient(false);if(e.key==='3')hud.orient(true);
 if(e.key==='f')el('expand').click();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
await hud.open();
if(hud.ready){
 el('opening').remove();
 const sample=document.querySelector('.nx-video>div');
 sample.className='nx-sample';sample.innerHTML='<b>SAMPLE</b>';
 document.body.dataset.ready='true';requestAnimationFrame(animate);
}else el('nx-road').textContent='Keep Map-data beside HTML';
