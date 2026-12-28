// RD01's lights. Two lamps share one channel, so all of the character has to
// come from timing and level. A low glow is always there while RD01 is awake.
// Gestures ride on top of it: chatter with uneven syllables, hums, sighs,
// double takes. They are generated fresh, so no two are quite the same.
//
// Lamp output only. Nothing here can ask for motion or change a vehicle state.

// Highest duty, percent. The Pico refuses anything above 25.
export const caps={
  road:{day:25,night:4,headlights:3,unknown:4},
  still:{day:25,night:10,headlights:3,unknown:10}
};

const between=(r,a,b)=>a+(b-a)*r();
const one=(r,list)=>list[Math.floor(r()*list.length)];

// Syllables. contour(0..1) sets the loudness across the phrase, the way pitch
// does in speech. Levels are fractions of the ceiling.
function talk(r,count,contour,{tempo=1,low=.06}={}){
  const out=[[0,low]];
  let t=0;
  for(let i=0;i<count;i++){
    const peak=contour(count>1?i/(count-1):1)*between(r,.82,1);
    const long=r()<.22;
    const hold=tempo*(long?between(r,190,320):between(r,60,130));
    const gap=tempo*(r()<.18?between(r,210,330):between(r,70,120));
    out.push([t+=60,peak],[t+=hold,peak*(long?.72:.92)],[t+=70,low],[t+=gap,low]);
  }
  return out;
}
// Even notes. Lengths are beats, a negative length is a rest.
function notes(beats,unit,peak,low=.08){
  const out=[[0,low]];
  let t=0;
  for(const [i,b] of beats.entries()){
    const len=Math.abs(b)*unit;
    if(b<0){out.push([t+=len,low]);continue;}
    const p=peak*(i%2?.8:1);
    out.push([t+len*.22,p],[t+len*.62,p*.85],[t+=len,low]);
  }
  return out;
}

// A question: a short run of syllables that ends on a long upward glide.
function ask(r){
  const run=talk(r,2+Math.floor(r()*3),u=>.35+.25*u),t=run.at(-1)[0];
  return [...run,[t+90,.35],[t+340,.7],[t+640,1],[t+770,.08]];
}

// Each returns [elapsed ms, fraction of the ceiling].
export const gestures={
  // Power on: a cold tube that will not quite catch, then does, then checks in.
  startup:r=>[[0,.02],[80,.3],[160,.02],[between(r,420,560),.02],[640,.5],[710,.05],[800,.36],[880,.02],
    [1350,.02],[1420,.7],[1500,.12],[1600,.55],[1700,.2],[2700,1],[3000,.86],[3500,.3],
    [3700,.12],[3780,.6],[3900,.12],[4000,.75],[4120,.12],[4230,1],[4560,.9],[4900,.15]],
  wake:()=>[[0,.05],[260,.22],[420,.1],[900,.8],[1150,.62],[1300,.95],[1500,.2]],

  // Everyday chatter.
  chatter:r=>talk(r,4+Math.floor(r()*5),u=>.85-.4*u+.15*Math.sin(u*9)),
  question:ask,
  excited:r=>talk(r,7+Math.floor(r()*4),u=>.7+.3*u,{tempo:.72}),
  grumble:r=>talk(r,5+Math.floor(r()*4),u=>.34-.12*u,{tempo:1.25,low:.03}),
  laugh:r=>{const n=4+Math.floor(r()*3);return notes(Array(n).fill(1),190,.9).map(([t,v])=>[t,v*(1-.55*t/(190*n))]);},
  agree:()=>[[0,.06],[70,.5],[170,.45],[250,.06],[330,.06],[400,.9],[620,.8],[760,.05]],
  hum:r=>notes(one(r,[[2,1,1,2,-1,1,3],[1,1,2,1,1,2,3],[3,1,2,-1,2,2],[1,2,1,2,1,3]]),190,.48),
  tap:r=>notes([1,1,1,-2,1,1,1,-(1+Math.floor(r()*3)),2],130,.5),
  whistle:()=>[[0,.05],[700,.9],[780,.7],[860,.95],[940,.72],[1300,.25],[1500,.12],[1900,.8],[2050,.6],[2250,.05]],
  sigh:()=>[[0,.05],[380,.5],[600,.46],[2100,.04]],
  yawn:()=>[[0,.05],[1300,.62],[1420,.5],[1540,.68],[1660,.55],[1800,.72],[3000,.03]],
  sneeze:()=>[[0,.05],[260,.24],[420,.05],[760,.4],[930,.05],[1250,.01],[1310,1],[1430,.9],[1540,.02],[1900,.02],[1970,.3],[2080,.04],[2220,.18],[2330,.05]],
  doubletake:()=>[[0,.05],[150,.3],[340,.26],[460,.04],[900,.04],[960,1],[1140,.35],[1220,.8],[1700,.6],[2000,.08]],
  think:r=>{
    const out=[[0,.05]];
    let t=0;
    for(let i=0,n=8+Math.floor(r()*7);i<n;i++){
      const v=between(r,.08,.55);
      out.push([t+=40,v],[t+=between(r,60,150),v]);
    }
    return [...out,[t+=180,.08],[t+=70,.85],[t+=140,.75],[t+=120,.05]];
  },
  cruise:r=>[[0,.1],[900,between(r,.4,.55)],[1500,.42],[2600,.1]],
  scan:()=>[[0,.04],[1000,.6],[1150,.6],[1500,.1],[1900,.34],[2300,.04]],
  ping:()=>[[0,.03],[70,.62],[180,.4],[520,.16],[1100,.02]],
  check:()=>[[0,.04],[80,.45],[170,.05],[340,.05],[420,.45],[510,.05],[900,.3],[1300,.04]],
  dream:r=>talk(r,2+Math.floor(r()*3),()=>.3,{tempo:1.3,low:.01}),
  sputter:r=>talk(r,2+Math.floor(r()*3),()=>between(r,.15,.5),{tempo:.7,low:.02}),

  // Answers to something that happened.
  attention:()=>[[0,.1],[90,1],[230,.85],[330,.1],[480,.1],[570,.8],[900,.6],[1200,.1]],
  answer:r=>talk(r,6+Math.floor(r()*3),u=>.95-.35*u+.1*Math.sin(u*11)),
  glance:()=>[[0,.06],[200,.45],[500,.35],[800,.06]],
  survey:()=>[[0,.05],[500,.75],[1000,.15],[1600,.75],[2100,.05]],
  follow:()=>[[0,.1],[300,.55],[1200,.6],[1700,.08]],
  search:()=>[[0,.08],[250,.35],[450,.08],[750,.55],[950,.08],[1250,.8],[1500,.7],[1800,.06]],
  view:()=>[[0,.1],[90,.75],[260,.6],[380,.12],[480,.6],[900,.08]],
  patrol:()=>[[0,.06],[200,.65],[700,.3],[1200,.4],[1700,.75],[2200,.05]],
  launch:()=>[[0,.08],[140,.3],[260,.08],[420,.4],[540,.1],[700,.5],[820,.14],[1700,1],[2300,.9],[3000,.15]],
  arrive:()=>[[0,.4],[300,.75],[1300,.2],[1500,.2],[1580,.5],[1700,.15],[1800,.6],[2050,.05]],
  hello:r=>[...talk(r,3,u=>.55+.45*u,{tempo:.85})],
  goodnight:()=>[[0,.1],[120,.8],[320,.7],[480,.06],[700,.06],[820,.8],[1000,.7],[2600,.03]],
  startle:()=>[[0,.1],[70,1],[330,1],[430,.03],[680,.03],[750,.9],[850,.1],[940,.9],[1040,.1],[1130,.8],[1700,.55],[2100,.12]],
  alert:()=>[[0,.1],[80,1],[300,.95],[400,.1],[520,.1],[600,1],[900,1],[1000,.12],[1120,.12],[1200,1],[1900,.8],[2300,.1]],
  watch:()=>[[0,.12],[400,.5],[1000,.55],[1150,.25],[1300,.55],[2100,.12]],
  relax:()=>[[0,.4],[300,.6],[700,.5],[2200,.05]]
};
// glow: resting duty by day, and in low light. breath: seconds per breath.
// loud: share of the ceiling. rest: gap between gestures, ms. does: habits
// and how often each comes up.
export const moods={
  driving:{glow:[5,.9],breath:3.4,loud:1,rest:[1000,3800],
    does:{chatter:5,cruise:3,think:3,scan:2,hum:2,question:2,whistle:1,laugh:.6,agree:1}},
  waiting:{glow:[4,.8],breath:4.2,loud:.8,rest:[900,3000],
    does:{tap:4,hum:3,sigh:2,question:2,think:1,chatter:1}},
  parked:{glow:[3,1],breath:5,loud:.8,rest:[2500,8000],
    does:{chatter:3,hum:3,think:2,question:1,sigh:1,sneeze:.4,yawn:.5}},
  desk:{glow:[4,1.4],breath:4.6,loud:1,rest:[1500,5200],
    does:{chatter:5,question:3,think:3,hum:3,whistle:1.5,doubletake:1,laugh:1,sneeze:.5,agree:1}},
  company:{glow:[5,1.8],breath:3.6,loud:1,rest:[900,2800],
    does:{chatter:5,question:4,agree:2,laugh:2,excited:2,whistle:1,think:1}},
  quiet:{glow:[2,.8],breath:6.5,loud:.55,rest:[5000,13000],
    does:{hum:3,sigh:3,yawn:2,grumble:1,check:1}},
  sentry:{glow:[1.2,.4],breath:8,loud:.5,rest:[5000,12000],
    does:{ping:5,scan:2,check:2,grumble:.6}},
  watching:{glow:[4,1.4],breath:2.8,loud:.8,rest:[700,2200],
    does:{watch:4,question:3,check:2,grumble:2}},
  alert:{glow:[6,2],breath:1.8,loud:1,rest:[600,1600],does:{alert:2,watch:3,check:2}},
  asleep:{glow:[.8,.3],breath:7.5,loud:.4,rest:[16000,42000],does:{dream:3,sigh:1}},
  booting:{glow:[2,.8],breath:3,loud:.6,rest:[900,2600],does:{sputter:3,think:2}}
};

const fresh=(age,max)=>Number.isFinite(age)&&age>=0&&age<=max;
const validLux=n=>Number.isInteger(n)&&n>=0&&n<=200000;

// Day or night. Every input is optional and darkness wins over glare.
export class LightProfile {
  day=false;
  brightSince=null;
  previous=null;
  source=null;
  beams=null;
  update(now,tablet,car){
    const lux=validLux(tablet?.lux)&&fresh(now-tablet.at,3000)?tablet.lux:null;
    const linked=car?.fitted===true&&!car.simulated&&car.link==='ok'&&!car.paused&&!car.busy&&
      fresh(car.age?.gear,1500)&&(['D','N','R'].includes(car.gear)||
        car.gear==='P'&&car.speed_kph===0&&fresh(car.age?.speed,1500));
    const beams=linked&&fresh(car.age?.lamps,car.gear==='P'?6000:12000)&&typeof car.headlights_on==='boolean'
      ?car.headlights_on:null;
    if(beams!==null)this.beams={on:beams,at:now};
    // One missed reading keeps headlights dimming for a while. A missing
    // reading on its own is not evidence of darkness.
    const lit=beams??(this.beams?.on===true&&fresh(now-this.beams.at,30000));
    const outside=linked&&fresh(car.age?.ambient,16000)&&validLux(car.ambient_lux)?car.ambient_lux:null;
    const source=lux!==null?(outside===null?'tablet':'both'):outside===null?null:'car';
    // BMW ambient reports are quantized in 100 lx increments.
    const dark=lux!==null&&lux<=35||outside!==null&&outside<=100;
    const bright=(lux===null||lux>=120)&&(outside===null||outside>=300);
    if(!source||this.previous===null||!fresh(now-this.previous,3000)||
       source!==this.source&&!this.day){
      this.day=false;this.brightSince=null;
    }
    this.previous=now;this.source=source;
    let profile;
    if(lit)profile='headlights';
    else if(!source)profile='unknown';
    else if(dark)profile='night';
    if(profile){
      this.day=false;this.brightSince=null;
    }else{
      if(bright)this.brightSince??=now;
      else this.brightSince=null;
      if(this.brightSince!==null&&now-this.brightSince>=3000)this.day=true;
      profile=this.day?'day':'night';
    }
    return {profile,tablet_lux:lux,car_lux:outside,headlights_on:beams};
  }
}

const cues=new Map([
  ['wake','wake'],['attention','attention'],['answer','answer'],['glance','glance'],
  ['survey','survey'],['follow','follow'],['search','search'],['road','view'],
  ['sighting','startle'],['patrol','patrol']
]);

// What just changed around RD01. Uses confirmed camera observations and the
// car's own reports. Provisional car data is good enough for a light show.
class Senses {
  mode=null;
  alert=null;
  here=false;
  size=null;
  lastApproach=-Infinity;
  lastHello=-Infinity;
  assisting=false;
  resting=false;
  car=null;
  sample(brain,car,now){
    const alert=brain.station.alert;
    const id=alert?.id??(alert?true:null);
    const mode=id!==null?'sentry':brain.mode;
    const guarding=mode==='sentry';
    const here=brain.present;
    const height=guarding&&brain.person?.h;
    const changed=this.mode!==mode;
    const resting=brain.asleep||brain.pendingSleep;
    let reaction=null;
    if(changed){this.size=null;this.here=false;this.lastApproach=-Infinity;}
    if(id!==null&&id!==this.alert)reaction='alert';
    else if(guarding&&here&&!this.here)reaction='startle';
    else if(guarding&&this.here&&!here&&!changed&&id===null)reaction='relax';
    else if(this.alert!==null&&id===null&&guarding&&!here)reaction='relax';
    else if(!guarding&&here&&!this.here&&!resting&&now-this.lastHello>=12000){
      reaction='attention';this.lastHello=now;
    }
    if(!Number.isFinite(height)||!here)this.size=null;
    else if(!this.size||now-this.size.at>1500)this.size={h:height,at:now};
    else if(!reaction&&height>=this.size.h*1.5&&height-this.size.h>=.18&&
            now-this.lastApproach>=9000){
      reaction='alert';this.lastApproach=now;this.size={h:height,at:now};
    }
    const vehicle=this.vehicle(car);
    reaction??=vehicle;
    if(!reaction&&brain.assisting&&!this.assisting&&!guarding)reaction='view';
    if(!reaction&&resting&&!this.resting)reaction='yawn';
    this.assisting=brain.assisting;this.resting=resting;
    this.here=here;this.mode=mode;this.alert=id;
    return reaction;
  }
  vehicle(car){
    if(car?.state==='asleep'){this.car={asleep:true};return null;}
    if(car?.link!=='ok'||!fresh(car.age_ms,1500))return null;
    const before=this.car;
    const side=['left','right'].includes(car.indicator)&&!car.hazards?car.indicator:null;
    this.car={gear:car.gear??before?.gear??null,locked:car.locked??before?.locked??null,side};
    if(!before)return null;
    if(before.asleep)return 'hello';
    if(before.gear==='P'&&['D','R'].includes(car.gear))return 'launch';
    if(before.gear&&before.gear!=='P'&&car.gear==='P')return 'arrive';
    if(before.locked===false&&car.locked===true)return 'goodnight';
    if(before.locked===true&&car.locked===false)return 'hello';
    return side&&side!==before.side?'view':null;
  }
}

function moodFor(brain,{car,issue}){
  if(brain.station.alert)return 'alert';
  if(brain.mode==='sentry')return brain.present?'watching':'sentry';
  if(brain.asleep||brain.pendingSleep)return 'asleep';
  if(brain.mode==='driving'){
    if(car?.link==='ok'&&fresh(car.age_ms,1500)&&car.speed_kph===0)
      return car.gear==='P'?'parked':'waiting';
    return issue===looking?'booting':'driving';
  }
  if(issue===looking)return 'booting';
  if(brain.present)return 'company';
  return brain.state==='quiet'?'quiet':brain.mode;
}
// The lamps do not need the camera. Showing life while it starts is the point.
const looking='Waiting for fresh vision';

const smooth=t=>t*t*(3-2*t);
function at(points,ms){
  for(let i=1;i<points.length;i++){
    const [a,lo]=points[i-1],[b,hi]=points[i];
    if(ms<b)return ms<=a?lo:lo+(hi-lo)*smooth((ms-a)/(b-a));
  }
  return points.at(-1)[1];
}
const urgent=new Set(['startle','alert','startup']);

export class Amber {
  constructor(random=Math.random){this.random=random;}
  boot=null;
  started=false;
  explicitSleep=false;
  ambient=new LightProfile();
  senses=new Senses();
  profile={profile:'unknown',cap_pct:caps.road.unknown};
  lastCue=null;
  mood=null;
  glow=0;            // eased resting duty, percent
  phase=0;
  last=null;
  act=null;          // the gesture on show
  next=null;         // one reaction may wait for it
  rest=0;            // no habit before this time
  habit=null;
  lamp=null;         // the Pico's current token
  quiet=-Infinity;
  level=0;
  lastLit=-Infinity;
  cleared=-Infinity;

  get pattern(){return this.lamp?this.act?.name??'glow':null;}
  // A lit lamp is ours, or was until a moment ago and has yet to report off.
  owns(now){return this.lamp!==null||now-this.lastLit<700;}
  snapshot(){
    return {...this.profile,duty_pct:this.lamp?this.lamp.level/10:0,pattern:this.pattern,mood:this.mood};
  }
  off(port){
    this.act=this.next=null;this.glow=this.level=0;
    if(!this.lamp)return;
    this.lamp=null;
    try{port.amber(0);}catch{/* The Pico expires unrefreshed output independently. */}
  }
  // Leave the channel dark for a moment, for a stop or the start of homing.
  pause(port,until){this.off(port);this.quiet=until;}

  begin(name,rank,loud,now){
    const points=gestures[name](this.random);
    this.act={name,points,rank,loud,at:now,ms:points.at(-1)[0],from:this.level};
  }

  tick(brain,x){
    const {port,cue,session,station}=brain;
    const {now,c,car,issue}=x;
    const light=this.ambient.update(now,station.cabinLight,car);
    if(c&&this.boot!==c.boot){
      this.boot=c.boot;this.started=false;this.senses=new Senses();
      this.lamp=this.act=this.next=null;this.glow=0;this.rest=now;
    }
    const mood=moodFor(brain,x),habits=moods[mood];
    const limits=mood==='driving'||mood==='waiting'||brain.mode==='driving'&&mood==='booting'?caps.road:caps.still;
    this.profile={...light,cap_pct:limits[light.profile]};
    // Someone else is using the lamps or asked for darkness. What happens
    // meanwhile is old news afterwards.
    if(!c||station.simulation||car?.simulated||station.guard||station.liveBench?.()||
       brain.light||this.explicitSleep){
      this.off(port);this.senses.sample(brain,car,now);this.lastCue=cue;
      return;
    }
    // A link hiccup only waits. An arrival is still news a second later.
    if(now<this.quiet||issue&&issue!==looking||port?.driver()?.warnings!==0||!port?.amberReady?.()||
       (session?session.boot!==c.boot||session.until<=now:
         !['HALTED','UNHOMED'].includes(c.state)||!port.control.snapshot().can_acquire)){
      this.off(port);
      return;
    }
    const day=light.profile==='day';
    const dt=Math.min(200,Math.max(0,now-(this.last??now)));this.last=now;
    if(this.mood!==mood){this.mood=mood;this.rest=Math.min(this.rest,now+habits.rest[0]);}

    const event=cue&&cue!==this.lastCue&&now-cue.at<1500?cues.get(cue.kind):null;
    this.lastCue=cue;
    let name=this.senses.sample(brain,car,now)??event;
    if(!this.started){
      this.started=true;
      if(!urgent.has(name))name=!session&&c.uptime_ms<90000?'startup':'wake';
    }
    if(name&&name!==this.act?.name){
      const rank=urgent.has(name)?3:2;
      if(rank>(this.act?.rank??0))this.begin(name,rank,1,now);
      else if(rank>=(this.next?.rank??0))this.next={name,rank,until:now+(rank===3?4000:1600)};
    }
    if(this.act&&now-this.act.at>=this.act.ms){
      this.act=null;
      this.rest=now+between(this.random,...habits.rest)*(day?1:1.2);
    }
    if(this.next&&now>this.next.until)this.next=null;
    if(!this.act&&this.next){this.begin(this.next.name,this.next.rank,1,now);this.next=null;}
    if(!this.act&&now>=this.rest){
      this.habit=this.choose(habits.does);
      this.begin(this.habit,1,habits.loud,now);
    }

    // Two slow waves that never line up keep the glow from looking mechanical.
    const target=Math.min(habits.glow[day?0:1],this.profile.cap_pct);
    this.glow+=(target-this.glow)*Math.min(1,dt/500);
    this.phase+=dt/1000/habits.breath;
    const breath=1+.3*Math.sin(2*Math.PI*this.phase)+.12*Math.sin(2*Math.PI*this.phase*.37);
    let level=this.glow*breath;
    if(this.act){
      const t=now-this.act.at,left=this.act.ms-t;
      const shape=at(this.act.points,t)*this.act.loud*this.profile.cap_pct;
      const from=t<90?this.act.from:level,weight=Math.max(0,Math.min(1,t/90,left/160));
      level=from+(shape-from)*weight;
    }else if(this.lamp){
      // Tuck the change of token into a small flutter of the glow.
      const age=now-this.lamp.at,near=Math.min(Math.max(0,this.lamp.due-age)/120,age/150);
      level*=.35+.65*Math.min(1,near);
    }
    this.level=level=Math.min(level,this.profile.cap_pct);
    this.show(port,c,now,Math.max(1,Math.round(level*10)));
  }

  choose(does){
    const list=Object.entries(does).filter(([name])=>name!==this.habit);
    let pick=this.random()*list.reduce((sum,[,w])=>sum+w,0);
    for(const [name,w] of list)if((pick-=w)<0)return name;
    return list.at(-1)[0];
  }

  // The Pico drops a token 450 ms after its last refresh and 2.6 s after its
  // first. Start a new one before that, at a dim moment when there is one.
  show(port,c,now,level){
    let lamp=this.lamp;
    if(lamp&&(now-lamp.last>=350||now-lamp.at>=400&&!c.lamp_enabled)){
      this.pause(port,now+300);
      return;
    }
    if(!lamp&&c.lamp_enabled){
      // The Pico's own power on light, or a token from before a host restart.
      if(!this.owns(now)&&now-this.cleared>=500){
        this.cleared=now;
        try{port.amber(0);}catch{/* Asked again shortly. */}
      }
      return;
    }
    const age=lamp?now-lamp.at:0,changed=level!==lamp?.level;
    const renew=lamp&&(age>=2250||(this.act?age>=1000&&level<=2*this.profile.cap_pct:age>=lamp.due));
    if(lamp&&!renew&&(now-lamp.last<(changed?45:200)))return;
    try{
      if(renew){port.amber(0);lamp=null;}
      const seq=port.amber(level,lamp?.token??0);
      this.lamp={token:lamp?.token??seq,at:lamp?.at??now,last:now,level,
        due:lamp?.due??between(this.random,1400,2150)};
      this.lastLit=now;
    }catch{this.off(port);}
  }
}
