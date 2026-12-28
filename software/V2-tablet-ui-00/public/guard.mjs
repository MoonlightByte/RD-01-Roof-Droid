// Sentry on the tablet: the car from above and RD01's red light going around it.
// Presentation only. The sweep is a picture, not a measured direction.
// It sends nothing to the droid, and its words come from the latest droid report.
const $=id=>document.getElementById(id),AWAY=45000;
/** What is truly watching. alert: someone in view, or a knock. */
export function guardStatus(r){
  const c=r?.companion;
  if(c?.mode!=='sentry')return null;
  const rest=c.rest,seeing=r.status.camera?.status==='observing',last=c.events?.at(-1);
  const person=seeing&&(r.observations?.some(o=>o.name==='person')||
    /person/i.test(last?.text??'')&&r.generated_mono_ms-last.at>=0&&r.generated_mono_ms-last.at<8000);
  const alert=person?'Someone is in view':rest?.looking?'Knock felt':'';
  const watch=rest?.camera_off?'Camera resting · a knock wakes it':seeing?'Camera is watching':'Camera is not watching';
  const faults=r.status.controller?.faults??[];
  return {alert,watch,dim:!!rest?.camera_off,blind:!seeing&&!rest?.camera_off,
    note:!r.status.controller?'Head controller not reporting':faults.length?'Head can’t turn · '+(faults.includes('driver')?'motor driver fault':'controller fault'):''};
}
const at=t=>new Date(t).toLocaleString([],{weekday:'short',hour:'numeric',minute:'2-digit'});
/** Sentry start, people, knocks and why the watch ended. No pictures and no places. */
export class WatchLog{
  constructor({load,save,clock=Date.now}){
    this.save=save;this.now=clock;this.on=false;this.seen=-Infinity;this.knocks=0;this.found=0;this.rows=[];
    try{const old=JSON.parse(load());if(Array.isArray(old))this.rows=old.filter(r=>Number.isFinite(r?.t)&&typeof r.text==='string').slice(-200);}catch{}
  }
  add(text,t=this.now()){
    this.rows.push({t,text});this.rows=this.rows.slice(-200);
    try{this.save(JSON.stringify(this.rows));}catch{/* Full storage must not stop the watch. */}
  }
  /** Returns a sentence when a watch has just ended. */
  update(r){
    const c=r?.companion;if(!c)return '';
    const mono=r.generated_mono_ms,knocks=c.rest?.knocks??0;
    if(mono<this.seen||knocks<this.knocks){this.seen=-Infinity;this.knocks=0;}   // the droid restarted
    if(c.mode==='sentry'){
      if(!this.on){
        this.on=true;this.found=0;this.knocks=knocks;this.seen=mono;
        // A reload of this page during a watch is not a new watch.
        if(this.rows.at(-1)?.text==='Sentry on'||this.rows.length&&!/^Sentry (on|off)/.test(this.rows.at(-1).text));
        else this.add('Sentry on');
      }
      for(const e of c.events??[])if(e.at>this.seen&&/person/i.test(e.text)){this.found++;this.add('Person seen',this.now()-Math.max(0,mono-e.at));}
      if(knocks>this.knocks){this.found++;this.add('Knock felt');}
      this.knocks=knocks;this.seen=Math.max(this.seen,mono);
      return '';
    }
    if(!this.on)return '';
    this.on=false;
    const v=r.car,why=v?.link==='ok'&&(v.state==='under_way'||v.speed_kph>0||v.gear&&v.gear!=='P')?'car started':v?.link==='ok'&&v.locked===false?'car unlocked':'';
    this.add('Sentry off'+(why?' · '+why:''));
    return `Sentry off${why?' · '+why:''} · ${this.found?this.found+(this.found===1?' event':' events')+' logged':'nothing logged'}`;
  }
  lines(n){return this.rows.slice(-n).reverse().map(r=>at(r.t)+' · '+r.text);}
}
/** Degrees the light turns each second: calm, quicker for an alert, slow while the camera rests. */
export const guardSpeed=status=>status?.alert?150:status?.dim?12:30;
export function guardView({allowed=()=>true,changed=()=>{}}={}){
  const view=$('guard-view'),sweep=$('guard-sweep'),still=matchMedia('(prefers-reduced-motion: reduce)');
  let status=null,since=null,shown=false,touched=-Infinity,timer,kind='',angle=0,last=0;
  const put=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text;};
  function draw(now){
    if(!shown)return;
    // One moving layer that ticks round twice a second. The tablet may show this all night.
    timer=setTimeout(()=>requestAnimationFrame(draw),status?.alert?125:500);
    if(!document.hidden&&!still.matches){
      angle=(angle+guardSpeed(status)*Math.min(.6,(now-last)/1000))%360;
      sweep.style.transform='rotate('+angle.toFixed(1)+'deg)';
    }
    last=now;
  }
  function show(on){
    if(on===shown)return;
    shown=on;view.hidden=!on;clearTimeout(timer);
    document.body.classList.toggle('guarding',on);changed(on);
    if(on)requestAnimationFrame(draw);
  }
  function touch(){touched=performance.now();show(false);}
  view.addEventListener('click',e=>{e.stopPropagation();touch();});
  // Someone using the tablet keeps the controls. Watch resumes when they stop.
  addEventListener('pointerdown',()=>{if(!shown)touched=performance.now();},true);
  return {get shown(){return shown;},get alert(){return !!status?.alert;},touch,update(r){
    status=r?guardStatus(r):null;
    if(!status){since=null;show(false);return;}
    if(since===null){since=performance.now();touched=since-AWAY+4000;}  // time to see the choice register
    if(!allowed()||performance.now()-touched<AWAY){show(false);return;}
    show(true);
    const next=status.alert?'alert':status.dim?'dim':'';
    if(next!==kind)view.className=kind=next;
    const m=Math.floor((performance.now()-since)/60000);
    put('guard-title',status.alert||'On guard');put('guard-watch',status.watch);put('guard-note',status.note);
    put('guard-time',m<1?'Watch just started':'On watch '+(m<60?m+' min':Math.floor(m/60)+' h '+m%60+' min'));
  }};
}
