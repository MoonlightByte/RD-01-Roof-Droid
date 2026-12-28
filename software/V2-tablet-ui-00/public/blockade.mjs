// Blockade Breaker: the RD01 space game. You captain an outlaw freighter running the Hegemony's
// blockade for the resistance; RD01 is gunner and engineer. Played by voice; see game.mjs.
// Pictures and sounds only: it never moves the droid's head or anything else on the droid.
// ALPHA, built from the proposal mockup (claude.ai artifact "Ion Patrol", renamed).
export const BLOCKADE_COMMANDS=['lock on','next target','fire','break left','break right','shields front','shields back',
  'power to guns','power to shields','power to engines','repair','repair the guns','repair the shields','repair the engines',
  'repair the jump drive','punch it','status'];
export function createBlockade(cv,hk){
// hk: say(text), sound() -> {ctx,out}|null, holdMic(ms)
const ctx=cv.getContext('2d');
let W=1000,H=625,F=850,U=1;
function size(){const w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}W=w;H=h;F=W*.85;U=W/1000;}
const C={glow:'#8adeff',amber:'#ffb428',red:'#ff5a4d',text:'#fff1da',dim:'#8ea2ad',bolt:'#ff8a3d'};
const rnd=(a,b)=>a+Math.random()*(b-a),pick=a=>a[Math.floor(Math.random()*a.length)];
const wrapA=a=>Math.atan2(Math.sin(a),Math.cos(a)),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mono=px=>`${Math.max(9,px*U).toFixed(1)}px "JetBrains Mono",ui-monospace,monospace`;
const disp=px=>`600 ${Math.max(10,px*U).toFixed(1)}px "Chakra Petch",ui-sans-serif,sans-serif`;

// ---- ship models (original designs), forward is +z ------------------------------------
function box(v,e,x0,x1,y0,y1,z0,z1){const b=v.length;for(const z of[z0,z1])for(const[x,y]of[[x0,y0],[x1,y0],[x1,y1],[x0,y1]])v.push([x,y,z]);for(let i=0;i<4;i++)e.push([b+i,b+(i+1)%4],[b+4+i,b+4+(i+1)%4],[b+i,b+4+i]);}
const M={
  dart:{name:'DART INTERCEPTOR',short:'Dart',r:46,hp:1,pts:100,
    v:[[0,0,46],[0,7,8],[0,-5,6],[-46,0,-12],[46,0,-12],[-14,0,-26],[14,0,-26],[0,0,-30],[-11,15,-26],[11,15,-26]],
    e:[[0,1],[0,2],[0,3],[0,4],[3,5],[4,6],[5,7],[6,7],[1,7],[2,7],[1,3],[1,4],[7,8],[7,9],[8,1],[9,1]]},
  hunter:(()=>{const v=[],e=[];for(let i=0;i<6;i++){const a=i*Math.PI/3+Math.PI/2;v.push([Math.cos(a)*16,Math.sin(a)*16,0]);e.push([i,(i+1)%6]);}
    v.push([0,0,24]);for(let i=0;i<6;i+=2)e.push([i,6]);
    for(let k=0;k<3;k++){const a=k*2*Math.PI/3+Math.PI/2;v.push([Math.cos(a)*44,Math.sin(a)*44,-12]);e.push([k*2,7+k]);}
    v.push([0,0,-16]);for(let i=1;i<6;i+=2)e.push([i,10]);
    return {name:'MANTIS HUNTER DRONE',short:'Mantis',r:44,hp:2,pts:250,v,e};})(),
  gunship:(()=>{const v=[],e=[];box(v,e,-20,20,-10,10,-80,60);box(v,e,-8,8,10,22,-60,-30);box(v,e,-40,-24,-5,5,-10,20);box(v,e,24,40,-5,5,-10,20);
    const n=v.length;v.push([0,0,100]);for(const i of[4,5,6,7])e.push([i,n]);
    return {name:'BASTION GUNSHIP',short:'Bastion',r:95,hp:3,pts:600,v,e};})(),
};
function orient(p,yaw,pitch,bank){let[x,y,z]=p,c=Math.cos(bank),s=Math.sin(bank);[x,y]=[x*c-y*s,x*s+y*c];c=Math.cos(pitch);s=Math.sin(pitch);[y,z]=[y*c+z*s,-y*s+z*c];c=Math.cos(yaw);s=Math.sin(yaw);[x,z]=[x*c+z*s,-x*s+z*c];return[x,y,z];}

// ---- camera ----------------------------------------------------------------------------
const cam={x:0,y:0,z:0,yaw:0,pitch:0,roll:0,yawRate:0,speed:240,breakDir:0};
const heading=()=>[Math.sin(cam.yaw)*Math.cos(cam.pitch),Math.sin(cam.pitch),Math.cos(cam.yaw)*Math.cos(cam.pitch)];
const sub=p=>[p[0]-cam.x,p[1]-cam.y,p[2]-cam.z];
function viewRel(d){let[x,y,z]=d,c=Math.cos(cam.yaw),s=Math.sin(cam.yaw);[x,z]=[x*c-z*s,x*s+z*c];c=Math.cos(cam.pitch);s=Math.sin(cam.pitch);[y,z]=[y*c-z*s,y*s+z*c];c=Math.cos(cam.roll);s=Math.sin(cam.roll);[x,y]=[x*c+y*s,-x*s+y*c];return[x,y,z];}
const proj=v=>v[2]<4?null:[W/2+F*v[0]/v[2],H/2-F*v[1]/v[2]];
const len=v=>Math.hypot(v[0],v[1],v[2]);
const offAngle=e=>{const v=e.v||viewRel(sub(e.pos));return Math.acos(clamp(v[2]/(len(v)||1),-1,1));};
function clockOf(pos){const v=viewRel(sub(pos)),a=Math.atan2(v[0],v[2])*180/Math.PI,h=Math.round(((a%360)+360)%360/30)%12,el=Math.atan2(v[1],Math.hypot(v[0],v[2]));return `${h===0?12:h} o'clock${el>.3?' high':el<-.3?' low':''}`;}

// ---- state -----------------------------------------------------------------------------
let enemies=[],bolts=[],debris=[],lasers=[],flashes=[],pending=[];
let lock=null,score=0,breakUntil=0,hitAt=-1e9,lastFire=0,nextSpawn=0,killed=0,best=0;
// The ship: an old freighter RD01 keeps flying. Shields front and aft, guns, engines, jump drive.
let hull=100,sys={shieldF:100,shieldA:100,guns:100,engines:100,jump:100},angle='even',power='even',charge=35,repairing=null,jumping=0,lastWarn={};
const SYS={shieldF:'front shield',shieldA:'aft shield',guns:'guns',engines:'engines',jump:'jump drive'};
let heard=null,over=0,finished=false;
const stars=Array.from({length:240},()=>[rnd(-1500,1500),rnd(-1000,1000),rnd(-1500,1500)]);
try{best=Number(localStorage.getItem('rd01-blockade-best'))||0;}catch{}

const LINES={
  contact:["Contact, {clock}. Hegemony {name}.","{name} inbound, {clock}.","Bandit, {clock}! {name} class.","I've got a {name} at {clock}. It's looking at us."],
  locked:["Locked!","Lock solid. Take the shot!","Locked. Your call."],
  hit:["Splash one!","Got him!","He's scrap!","Direct hit! That's {score}.","Ha! Did you see that?"],
  damaged:["Hit! He's still flying.","Armor's cracking. Again!","Damaged. One more."],
  miss:["Nothing in the sights.","Missed. Lock on first.","Shooting at stars again?"],
  early:["Not locked yet!","Hold on, still locking."],
  incoming:["Bolts incoming, {clock}!","He's shooting! {clock}!","Incoming fire, {clock}!"],
  dodged:["Missed us!","Nice break!","Too slow!"],
  shielded:["{side} shield took it. {pct} percent.","Bounced off the {side} shield!","{side} shield holding at {pct}."],
  hurt:["Hull hit! The {what} is sparking!","We're hit! {what} damaged!","That one got through. The {what} took it."],
  down_sys:["The {what} is down!","Lost the {what}!","{what} offline! Say repair."],
  fixing:["On it. Fixing the {what}.","Hold her steady, I'm in the {what}.","Rerouting the {what}. Don't touch anything."],
  fixed:["{what} back up!","Fixed! Mostly.","{what} is working. Don't ask how."],
  busy:["I'm busy fixing! Lock has to wait.","Can't hold a lock and a wrench!"],
  nojump:["Jump drive's broken. It's not my fault!","The jump drive is dead. Repair it first!"],
  notready:["Not ready! {pct} percent.","Still charging. {pct} percent!"],
  jumped:["Through the blockade! Plus 500.","Ha! Lost them!","Jump complete. The Hegemony will never find us. Probably."],
  tail:["He's on our tail!","Bandit behind us!","Check six, check six!"],
  down:["Shot it down!","Bolt destroyed!","Not today."],
  jink:["It jinked! Lock broken.","Slippery one. Re-locking."],
};
const fill=(t,v)=>t.replace(/\{(\w+)\}/g,(_,k)=>v[k]??'');

// ---- comms line ------------------------------------------------------------------------
let comm={text:'Blockade ahead. Hegemony fighters. Let\'s break through.',at:0},queue=[],lastSay=0;
function say(text,urgent=false){text=text[0].toUpperCase()+text.slice(1);const now=performance.now();if(urgent||now-lastSay>1500){comm={text,at:now};lastSay=now;queue=[];hk.say(text);}else if(queue.length<2)queue.push(text);}

// ---- sound (all synthesised) -------------------------------------------------------------
let ac=null,out=null;const HOLD={laser:300,boom:950,small:260,alarm:560,shield:380,hurt:520,whoosh:620};
function tone(t,{type='sawtooth',from,to,dur,lvl=.15}){const o=ac.createOscillator(),g=ac.createGain();o.type=type;o.frequency.setValueAtTime(from,t);o.frequency.exponentialRampToValueAtTime(to,t+dur);g.gain.setValueAtTime(lvl,t);g.gain.exponentialRampToValueAtTime(.001,t+dur);o.connect(g).connect(out);o.start(t);o.stop(t+dur+.02);}
function noise(t,dur,from,to,lvl){const b=ac.createBuffer(1,Math.ceil(ac.sampleRate*dur),ac.sampleRate),d=b.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;const s=ac.createBufferSource(),f=ac.createBiquadFilter(),g=ac.createGain();s.buffer=b;f.type='lowpass';f.frequency.setValueAtTime(from,t);f.frequency.exponentialRampToValueAtTime(to,t+dur);g.gain.setValueAtTime(lvl,t);g.gain.exponentialRampToValueAtTime(.001,t+dur);s.connect(f).connect(g).connect(out);s.start(t);}
const SFX={
  laser:t=>{tone(t,{from:2300,to:170,dur:.16,lvl:.12});tone(t+.07,{from:2100,to:160,dur:.16,lvl:.1});},
  boom:t=>{noise(t,1,2600,50,.5);tone(t,{type:'sine',from:130,to:38,dur:.7,lvl:.35});},
  small:t=>noise(t,.25,4000,500,.3),
  beep:t=>tone(t,{type:'square',from:1250,to:1250,dur:.045,lvl:.05}),
  locked:t=>{tone(t,{type:'square',from:1250,to:1250,dur:.4,lvl:.05});tone(t,{type:'square',from:1870,to:1870,dur:.4,lvl:.025});},
  alarm:t=>{for(let i=0;i<3;i++)tone(t+i*.16,{type:'square',from:900,to:620,dur:.12,lvl:.06});},
  shield:t=>{tone(t,{type:'sine',from:300,to:1500,dur:.35,lvl:.15});noise(t,.3,6000,2000,.1);},
  hurt:t=>{noise(t,.5,1200,80,.5);tone(t,{from:220,to:55,dur:.5,lvl:.25});},
  whoosh:t=>noise(t,.6,500,3200,.2),
};
function sfx(n){const s=hk.sound();if(!s)return;ac=s.ctx;out=s.out;SFX[n](ac.currentTime+.01);if(HOLD[n])hk.holdMic(HOLD[n]);}

// ---- enemies ---------------------------------------------------------------------------
function rel(e,t){const s=e.s;let lx=s.R*Math.sin(s.a*t+s.p1),ly=s.H*Math.sin(s.b*t+s.p2),lz=s.Z+s.D*Math.cos(s.c*t+s.p3);
  if(e.kind==='hunter')lx+=70*Math.sin(2.7*t)+40*Math.sin(5.3*t);
  const c=Math.cos(s.anchor),n=Math.sin(s.anchor);return[lx*c+lz*n,ly,-lx*n+lz*c];}
function spawn(kind,now){
  const m=M[kind],e={kind,m,hp:m.hp,t:0,s:{R:rnd(280,560),a:rnd(.22,.4),p1:rnd(0,6.3),H:rnd(60,200),b:rnd(.25,.5),p2:rnd(0,6.3),Z:rnd(450,800),D:rnd(500,950),c:rnd(.16,.3),p3:0,anchor:cam.yaw+rnd(-.6,.6)},
    pos:[0,0,0],vel:[0,0,1],yaw:0,pitch:0,bank:0,nextShot:now+rnd(1200,2600),front:true,lastTail:0};
  if(kind==='gunship'){e.s.R*=.45;e.s.a*=.6;e.s.D*=.45;e.s.Z=rnd(750,1000);}
  move(e,0,true);enemies.push(e);
  say(fill(pick(LINES.contact),{clock:clockOf(e.pos),name:m.short}));sfx('beep');
}
function move(e,dt,first=false){
  e.t+=dt;const a=rel(e,e.t),b=rel(e,e.t+.05),h=heading();
  e.pos=[cam.x+a[0],cam.y+a[1],cam.z+a[2]];
  const v=[(b[0]-a[0])/.05+h[0]*cam.speed,(b[1]-a[1])/.05+h[1]*cam.speed,(b[2]-a[2])/.05+h[2]*cam.speed];
  const ny=Math.atan2(v[0],v[2]),np=Math.atan2(v[1],Math.hypot(v[0],v[2]));
  if(!first&&dt>0){const rate=wrapA(ny-e.yaw)/dt;e.bank+=(clamp(-rate*.9,-1.2,1.2)-e.bank)*Math.min(1,dt*3);}
  e.yaw=ny;e.pitch=np;e.vel=v;
}

// ---- actions -----------------------------------------------------------------------------
function lockOn(next=false){
  const list=enemies.slice().sort((a,b)=>offAngle(a)-offAngle(b));
  if(!list.length){say('Radar is clear.');return;}
  let t=list[0];if(next&&lock){const i=list.indexOf(lock.e);t=list[(i+1)%list.length];}
  lock={e:t,prog:0,done:false,beep:0};
  say(viewRel(sub(t.pos))[2]<0?`${t.m.short} behind us. Coming about!`:`Tracking the ${t.m.short}.`,true);
}
function fire(now){
  if(now-lastFire<300)return;lastFire=now;sfx('laser');lasers.push({at:now});
  const threat=bolts.filter(b=>len(sub(b.p))<750&&viewRel(sub(b.p))[2]>0).sort((a,b)=>len(sub(a.p))-len(sub(b.p)))[0];
  if(threat){threat.dead=true;pending.push({at:now+120,fn:()=>{flashes.push({pos:threat.p.slice(),at:performance.now(),size:22,col:C.bolt});score+=25;say(pick(LINES.down),true);sfx('small');}});return;}
  if(sys.guns<35&&Math.random()<.5){say('Guns jammed! Repair the guns!',true);return;}
  const locked=lock&&lock.done&&enemies.includes(lock.e)&&offAngle(lock.e)<.16?lock.e:null;
  const free=enemies.find(e=>offAngle(e)<.045);
  const target=locked||free;
  if(!target){say(pick(lock&&!lock.done?LINES.early:LINES.miss));return;}
  pending.push({at:now+Math.min(380,len(sub(target.pos))/3),fn:()=>hit(target)});
}
function hit(e){
  if(!enemies.includes(e))return;const now=performance.now();e.hp--;
  if(e.hp>0){flashes.push({pos:e.pos.slice(),at:now,size:26,col:C.amber});sfx('small');say(pick(LINES.damaged),true);return;}
  enemies=enemies.filter(x=>x!==e);if(lock&&lock.e===e)lock=null;
  for(const[i,j]of e.m.e){const a=orient(e.m.v[i],e.yaw,e.pitch,e.bank),b=orient(e.m.v[j],e.yaw,e.pitch,e.bank),mid=[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2],dir=[rnd(-1,1),rnd(-1,1),rnd(-1,1)],sp=rnd(50,170);
    debris.push({mid:[e.pos[0]+mid[0],e.pos[1]+mid[1],e.pos[2]+mid[2]],a:[a[0]-mid[0],a[1]-mid[1],a[2]-mid[2]],b:[b[0]-mid[0],b[1]-mid[1],b[2]-mid[2]],v:[e.vel[0]*.4+dir[0]*sp,e.vel[1]*.4+dir[1]*sp,e.vel[2]*.4+dir[2]*sp],spin:rnd(-5,5),at:now});}
  flashes.push({pos:e.pos.slice(),at:now,size:e.m.r*1.6,col:C.amber});
  score+=e.m.pts;killed++;sfx('boom');say(fill(pick(LINES.hit),{score}),true);
  if(score>best){best=score;try{localStorage.setItem('rd01-blockade-best',String(best));}catch{}}
}
function evade(dir,now){if(sys.engines<25){say("Engines won't answer! Repair them!",true);return;}breakUntil=now+900;cam.breakDir=dir;if(lock)lock.prog*=.5;sfx('whoosh');}
function repair(which,now){
  if(repairing){say(`Already fixing the ${SYS[repairing.sys]}!`);return;}
  const k=which||Object.keys(sys).sort((a,b)=>sys[a]-sys[b])[0];
  if(sys[k]>=95){say('Nothing to fix. For once.');return;}
  repairing={sys:k,until:now+3500};say(fill(pick(LINES.fixing),{what:SYS[k]}),true);
}
function punch(now){
  if(jumping)return;
  if(sys.jump<40){say(pick(LINES.nojump),true);return;}
  if(charge<100){say(fill(pick(LINES.notready),{pct:Math.floor(charge)}),true);return;}
  jumping=now+1800;lock=null;bolts=[];sfx('whoosh');say('Punching it!',true);
}
function hullHit(now){
  hull=Math.max(0,hull-14);hitAt=now;sfx('hurt');
  const k=pick(['guns','engines','jump']);const was=sys[k];sys[k]=Math.max(0,sys[k]-rnd(30,55));
  if(hull<=0){over=now+4500;say(`Hull breach! We're done. Score ${score}.`+(score>=best&&score>0?' New best!':''),true);return;}
  say(fill(pick(was>=25&&sys[k]<25?LINES.down_sys:LINES.hurt),{what:SYS[k]}),true);
}
function cmd(name){
  const now=performance.now();heard={text:name,at:now};
  if(over||jumping)return;
  if(name==='lock on')lockOn();else if(name==='next target')lockOn(true);else if(name==='fire')fire(now);
  else if(name==='break left')evade(-1,now);else if(name==='break right')evade(1,now);
  else if(name==='shields front'||name==='shields back'){angle=name==='shields front'?'fwd':'aft';say(angle==='fwd'?'Shields angled forward.':'Shields to the back!',true);sfx('shield');}
  else if(name.startsWith('power to ')){power=name.slice(9);say({guns:'Power to the guns. Locks come faster.',shields:'Power to shields. They recharge faster.',engines:'Power to engines. Jump drive charging double.'}[power],true);}
  else if(name==='repair')repair(null,now);
  else if(name==='repair the shields')repair(sys.shieldF<=sys.shieldA?'shieldF':'shieldA',now);
  else if(name.startsWith('repair the '))repair({guns:'guns',engines:'engines','jump drive':'jump'}[name.slice(11)],now);
  else if(name==='punch it')punch(now);
  else if(name==='status')say(`Score ${score}. Hull ${Math.round(hull)} percent. `+(sys.jump<40?'Jump drive is out.':`Jump drive ${Math.floor(charge)} percent.`),true);
}

// ---- simulation --------------------------------------------------------------------------
function step(dt,now){
  // camera: cruise, or chase the locked bandit; banks into turns
  let wantYaw=cam.yaw+.25*Math.sin(now/4000)*dt,wantPitch=.06*Math.sin(now/5300);
  const t=lock&&enemies.includes(lock.e)?lock.e:null;
  if(t){const d=sub(t.pos);wantYaw=Math.atan2(d[0],d[2]);wantPitch=clamp(Math.atan2(d[1],Math.hypot(d[0],d[2])),-.5,.5);}
  let rate=clamp(wrapA(wantYaw-cam.yaw)*2.2,-1.3,1.3);if(now<breakUntil)rate=cam.breakDir*1.9;
  cam.yawRate+=(rate-cam.yawRate)*Math.min(1,dt*4);cam.yaw=wrapA(cam.yaw+cam.yawRate*dt);
  cam.pitch+=(wantPitch-cam.pitch)*Math.min(1,dt*1.5);
  cam.roll+=(-cam.yawRate*.45-cam.roll)*Math.min(1,dt*3);
  const h=heading();cam.x+=h[0]*cam.speed*dt;cam.y+=h[1]*cam.speed*dt;cam.z+=h[2]*cam.speed*dt;

  if(over){if(now>over)finished=true;return;}
  if(jumping){if(now>jumping){jumping=0;enemies=[];charge=0;score+=500;nextSpawn=now+7000;say(pick(LINES.jumped),true);}else{cam.speed=240+(1-(jumping-now)/1800)*9000;return;}}
  cam.speed=240;
  // ship systems: shields recharge unless knocked out, the jump drive charges, RD01 repairs one thing at a time
  for(const k of['shieldF','shieldA'])if(sys[k]>0)sys[k]=Math.min(100,sys[k]+dt*(power==='shields'?6:1.5));
  if(sys.jump>=40)charge=Math.min(100,charge+dt*(power==='engines'?2.4:1.2));
  if(charge>=100&&!lastWarn.jump){lastWarn.jump=true;say('Jump drive charged! Say punch it.',true);}if(charge<100)lastWarn.jump=false;
  if(repairing&&now>repairing.until){const k=repairing.sys;sys[k]=Math.min(100,Math.max(sys[k],0)+60);repairing=null;sfx('shield');say(fill(pick(LINES.fixed),{what:SYS[k]}),true);}
  // spawns: two at a time, three later, a gunship now and then
  const want=killed<3?2:3;
  if(enemies.length<want&&now>nextSpawn){spawn(killed%7===6&&!enemies.some(e=>e.kind==='gunship')?'gunship':Math.random()<.3?'hunter':'dart',now);nextSpawn=now+rnd(2500,5000);}
  for(const e of enemies){
    move(e,dt);e.v=viewRel(sub(e.pos));const dist=len(e.v),front=e.v[2]>0;
    if(e.front&&!front&&dist<520&&now-e.lastTail>9000){e.lastTail=now;say(pick(LINES.tail));}
    e.front=front;
    if(now>e.nextShot){const d=sub(e.pos).map(x=>-x),dl=len(d),f=[Math.sin(e.yaw)*Math.cos(e.pitch),Math.sin(e.pitch),Math.cos(e.yaw)*Math.cos(e.pitch)];
      if(dl<1200&&dl>160&&(f[0]*d[0]+f[1]*d[1]+f[2]*d[2])/dl>-.3){
        e.nextShot=now+rnd(3000,5500);const sp=520,tt=dl/sp,aim=[cam.x+h[0]*cam.speed*tt-e.pos[0],cam.y+h[1]*cam.speed*tt-e.pos[1],cam.z+h[2]*cam.speed*tt-e.pos[2]],n=len(aim);
        bolts.push({p:e.pos.slice(),v:aim.map(x=>x/n*sp),born:now,side:e.v&&e.v[2]<0?'aft':'fwd'});sfx('alarm');say(fill(pick(LINES.incoming),{clock:clockOf(e.pos)}),true);}
      else e.nextShot=now+500;}
  }
  // lock: fills only while the bandit is near the crosshair
  if(lock){
    if(!enemies.includes(lock.e))lock=null;
    else if(!lock.done){
      const off=offAngle(lock.e),speed=(power==='guns'?1.6:1)*(sys.guns<35?.5:1);
      if(repairing){if(!lastWarn.busy||now-lastWarn.busy>6000){lastWarn.busy=now;say(pick(LINES.busy));}}
      else lock.prog=off<.2?lock.prog+dt*speed/(lock.e.kind==='gunship'?1.6:1.0):Math.max(0,lock.prog-dt*.4);
      if(lock.e.kind==='hunter'&&lock.prog>.4&&Math.random()<dt*.35){lock.prog=0;say(pick(LINES.jink));}
      if(lock.prog>=1){lock.done=true;lock.doneAt=now;sfx('locked');say(pick(LINES.locked),true);}
      else if(lock.prog>0&&now>lock.beep){sfx('beep');lock.beep=now+Math.max(90,420*(1-lock.prog));}
    }
  }
  // enemy bolts
  for(const b of bolts){
    if(!(now<breakUntil)){const to=sub(b.p).map(x=>-x),n=len(to)||1,k=Math.min(1,dt*2.5);b.v=b.v.map((x,i)=>x+(to[i]/n*520-x)*k);}
    b.p=[b.p[0]+b.v[0]*dt,b.p[1]+b.v[1]*dt,b.p[2]+b.v[2]*dt];const d=sub(b.p),dist=len(d);
    if(b.dead)continue;
    if(dist<60){b.dead=true;
      if(now<breakUntil+250){say(pick(LINES.dodged),true);}
      else{const k=b.side==='aft'?'shieldA':'shieldF',dmg=34*(angle===b.side?.55:angle==='even'?1:1.4);
        if(sys[k]>0){sys[k]=Math.max(0,sys[k]-dmg);sfx('shield');hitAt=now-250;
          say(sys[k]===0?fill(pick(LINES.down_sys),{what:SYS[k]}):fill(pick(LINES.shielded),{side:b.side==='aft'?'aft':'front',pct:Math.round(sys[k])}),true);}
        else hullHit(now);}}
    else if(d[0]*b.v[0]+d[1]*b.v[1]+d[2]*b.v[2]>0&&dist>60){b.dead=true;if(dist<260)say(pick(LINES.dodged));}
    else if(now-b.born>6000)b.dead=true;
  }
  bolts=bolts.filter(b=>!b.dead);
  for(const p of pending)if(now>=p.at){p.done=true;p.fn();}
  pending=pending.filter(p=>!p.done);
  if(queue.length&&now-lastSay>1700){comm={text:queue.shift(),at:now};lastSay=now;hk.say(comm.text);}
}

// ---- drawing -----------------------------------------------------------------------------
function line(a,b){ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);}
function glowStroke(col,w){ctx.strokeStyle=col;ctx.globalAlpha=.22;ctx.lineWidth=w*3.2;ctx.stroke();ctx.globalAlpha=1;ctx.lineWidth=w;ctx.stroke();}
function drawStars(){
  const h=heading();ctx.beginPath();
  for(const s of stars){
    const d=[s[0]-cam.x,s[1]-cam.y,s[2]-cam.z].map((x,i)=>{const R=i===1?1000:1500;return((x+R)%(2*R)+2*R)%(2*R)-R;});
    const st=30+cam.speed*.25,a=proj(viewRel(d)),b=proj(viewRel([d[0]+h[0]*st,d[1]+h[1]*st,d[2]+h[2]*st]));
    if(a&&b){ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0]+.6,b[1]+.6);}
  }
  ctx.strokeStyle='rgba(215,235,255,.7)';ctx.lineWidth=1.2*U;ctx.stroke();
}
function drawModel(m,pos,yaw,pitch,bank,col){
  ctx.beginPath();const pts=m.v.map(p=>{const w=orient(p,yaw,pitch,bank);return proj(viewRel(sub([pos[0]+w[0],pos[1]+w[1],pos[2]+w[2]])));});
  for(const[i,j]of m.e)if(pts[i]&&pts[j])line(pts[i],pts[j]);
  glowStroke(col,1.4*U);
}
function brackets(x,y,s,rot,col,lw){
  ctx.save();ctx.translate(x,y);ctx.rotate(rot);ctx.beginPath();
  for(let i=0;i<4;i++){ctx.rotate(Math.PI/2);ctx.moveTo(s,s*.45);ctx.lineTo(s,s);ctx.lineTo(s*.45,s);}
  ctx.restore();glowStroke(col,lw);
}
function edgeArrow(v,col){
  let ang=Math.atan2(-v[1],v[0]);if(Math.abs(v[0])<1&&Math.abs(v[1])<1)ang=Math.PI/2;
  const rx=W/2-34*U,ry=H/2-34*U,x=W/2+Math.cos(ang)*rx,y=H/2+Math.sin(ang)*ry;
  ctx.save();ctx.translate(x,y);ctx.rotate(ang);ctx.beginPath();ctx.moveTo(14*U,0);ctx.lineTo(-8*U,-10*U);ctx.lineTo(-8*U,10*U);ctx.closePath();ctx.fillStyle=col;ctx.fill();ctx.restore();
}
function drawHorizon(){
  ctx.beginPath();
  for(const deg of[-10,0,10]){
    const y=Math.tan(deg*Math.PI/180)*10000;
    const L=proj(viewRel(sub([cam.x+Math.sin(cam.yaw-.32)*10000,cam.y+y,cam.z+Math.cos(cam.yaw-.32)*10000])));
    const R=proj(viewRel(sub([cam.x+Math.sin(cam.yaw+.32)*10000,cam.y+y,cam.z+Math.cos(cam.yaw+.32)*10000])));
    if(!L||!R)continue;const mx=(L[0]+R[0])/2,my=(L[1]+R[1])/2;
    for(const[a,b]of[[L,[L[0]+(mx-L[0])*.55,L[1]+(my-L[1])*.55]],[[R[0]+(mx-R[0])*.55,R[1]+(my-R[1])*.55],R]])line(a,b);
  }
  ctx.strokeStyle='rgba(53,224,210,.28)';ctx.lineWidth=1.2*U;ctx.stroke();
}
function drawWorld(now){
  drawStars();drawHorizon();
  for(const e of enemies){
    const v=e.v||viewRel(sub(e.pos)),p=proj(v),locked=lock&&lock.e===e;
    drawModel(e.m,e.pos,e.yaw,e.pitch,e.bank,locked?(lock.done?C.red:C.amber):C.text);
    if(p&&p[0]>-50&&p[0]<W+50&&p[1]>-50&&p[1]<H+50){
      const s=Math.max(16*U,F*e.m.r/v[2]*1.25);
      if(locked){const k=lock.done?0:1-lock.prog;brackets(p[0],p[1],s*(1+k*1.4),lock.done?now/700:k*Math.PI/2,lock.done?C.red:C.amber,2*U);
        const lead=proj(viewRel(sub([e.pos[0]+e.vel[0]*.3,e.pos[1]+e.vel[1]*.3,e.pos[2]+e.vel[2]*.3])));
        if(lead){ctx.beginPath();ctx.arc(lead[0],lead[1],5*U,0,7);glowStroke(lock.done?C.red:C.amber,1.4*U);}
        ctx.fillStyle=lock.done?C.red:C.amber;ctx.font=disp(15);ctx.textAlign='center';ctx.fillText(lock.done?'LOCKED':'LOCKING '+Math.round(lock.prog*100)+'%',p[0],p[1]-s*(1+(lock.done?0:1-lock.prog)*1.4)-8*U);}
      else{ctx.beginPath();ctx.moveTo(p[0],p[1]-9*U);ctx.lineTo(p[0]+9*U,p[1]);ctx.lineTo(p[0],p[1]+9*U);ctx.lineTo(p[0]-9*U,p[1]);ctx.closePath();glowStroke(C.glow,1.2*U);
        ctx.fillStyle=C.glow;ctx.font=mono(11);ctx.textAlign='left';ctx.fillText(Math.round(len(v))+' m',p[0]+13*U,p[1]+4*U);}
    }else if(locked)edgeArrow(v,lock.done?C.red:C.amber);
  }
  if(!lock)for(const e of enemies){const v=e.v||viewRel(sub(e.pos)),p=proj(v);if(!p||p[0]<0||p[0]>W||p[1]<0||p[1]>H){ctx.globalAlpha=.45;edgeArrow(v,C.glow);ctx.globalAlpha=1;}}
  // enemy bolts
  for(const b of bolts){const a=proj(viewRel(sub(b.p))),c=proj(viewRel(sub([b.p[0]-b.v[0]*.05,b.p[1]-b.v[1]*.05,b.p[2]-b.v[2]*.05])));
    if(!a)continue;const r=clamp(F*7/Math.max(10,viewRel(sub(b.p))[2]),2*U,40*U);
    const g=ctx.createRadialGradient(a[0],a[1],0,a[0],a[1],r*2.2);g.addColorStop(0,'rgba(255,240,200,1)');g.addColorStop(.35,'rgba(255,138,61,.9)');g.addColorStop(1,'rgba(255,90,77,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(a[0],a[1],r*2.2,0,7);ctx.fill();
    if(c){ctx.beginPath();line(a,c);ctx.strokeStyle='rgba(255,138,61,.6)';ctx.lineWidth=r*.8;ctx.stroke();}}
  // debris
  ctx.beginPath();debris=debris.filter(d=>now-d.at<1600);
  for(const d of debris){const t=(now-d.at)/1000,ang=d.spin*t,c=Math.cos(ang),s=Math.sin(ang),m=[d.mid[0]+d.v[0]*t,d.mid[1]+d.v[1]*t,d.mid[2]+d.v[2]*t];
    const A=proj(viewRel(sub([m[0]+d.a[0]*c-d.a[1]*s,m[1]+d.a[0]*s+d.a[1]*c,m[2]+d.a[2]]))),B=proj(viewRel(sub([m[0]+d.b[0]*c-d.b[1]*s,m[1]+d.b[0]*s+d.b[1]*c,m[2]+d.b[2]])));
    if(A&&B)line(A,B);}
  ctx.strokeStyle=C.amber;ctx.lineWidth=1.4*U;ctx.globalAlpha=.85;ctx.stroke();ctx.globalAlpha=1;
  flashes=flashes.filter(f=>now-f.at<700);
  for(const f of flashes){const v=viewRel(sub(f.pos)),p=proj(v);if(!p)continue;const k=(now-f.at)/700,r=F*f.size/v[2]*(.5+k*1.5);
    const g=ctx.createRadialGradient(p[0],p[1],0,p[0],p[1],Math.max(1,r));g.addColorStop(0,`rgba(255,245,210,${1-k})`);g.addColorStop(.4,`rgba(255,180,40,${(1-k)*.7})`);g.addColorStop(1,'rgba(255,90,40,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(p[0],p[1],Math.max(1,r),0,7);ctx.fill();}
  // our guns: twin bolts from the wing roots to the crosshair
  lasers=lasers.filter(l=>now-l.at<180);
  for(const l of lasers){const k=(now-l.at)/180;ctx.beginPath();
    for(const sx of[W*.06,W*.94]){const sy=H*1.02,ex=W/2,ey=H/2,p=t=>[sx+(ex-sx)*t,sy+(ey-sy)*t];line(p(Math.max(0,k-.35)),p(k));}
    glowStroke(C.red,3*U);}
}
function drawHud(now){
  // crosshair
  const cx=W/2,cy=H/2,g=10*U,r=26*U;ctx.beginPath();
  line([cx-r,cy],[cx-g,cy]);line([cx+g,cy],[cx+r,cy]);line([cx,cy-r],[cx,cy-g]);line([cx,cy+g],[cx,cy+r]);
  glowStroke(C.glow,1.3*U);
  // shields (top left)
  drawShip(now);
  // score (top right)
  ctx.textAlign='right';ctx.fillStyle=C.dim;ctx.font=mono(11);ctx.fillText('SCORE',W-18*U,26*U);
  ctx.fillStyle=C.text;ctx.font=disp(24);ctx.fillText(String(score).padStart(5,'0'),W-18*U,52*U);
  ctx.fillStyle=C.dim;ctx.font=mono(10);ctx.fillText('BEST '+String(best).padStart(5,'0'),W-18*U,68*U);
  // lock state (top centre) and the last command heard
  // jump drive charge under the lock state
  ctx.textAlign='center';const jw=150*U;ctx.fillStyle='rgba(142,162,173,.18)';ctx.fillRect(W/2-jw/2,62*U,jw,5*U);
  ctx.fillStyle=sys.jump<40?C.red:charge>=100?(Math.floor(now/300)%2?C.glow:C.text):C.glow;ctx.fillRect(W/2-jw/2,62*U,jw*(sys.jump<40?1:charge/100),5*U);
  ctx.font=mono(10);ctx.fillStyle=sys.jump<40?C.red:C.dim;ctx.fillText(sys.jump<40?'JUMP DRIVE OUT':charge>=100?'JUMP READY · "PUNCH IT"':'JUMP '+Math.floor(charge)+'%',W/2,80*U);
  const ls=over?'GAME OVER':jumping?'JUMPING':lock?(lock.done?'LOCKED':'LOCKING'):bolts.length?'INCOMING':enemies.length?'NO LOCK':'SCANNING';
  ctx.fillStyle=ls==='LOCKED'||ls==='INCOMING'||ls==='PATROL OVER'?C.red:ls==='LOCKING'?C.amber:C.glow;ctx.font=disp(17);ctx.fillText(ls,W/2,30*U);
  if(heard&&now-heard.at<1400){ctx.globalAlpha=1-(now-heard.at)/1400;ctx.fillStyle=C.text;ctx.font=mono(12);ctx.fillText(`heard: "${heard.text}"`,W/2,48*U);ctx.globalAlpha=1;}
  // target display (bottom left)
  const bx=18*U,bw=230*U,bh=150*U,by=H-18*U-bh;
  ctx.fillStyle='rgba(4,14,20,.78)';ctx.fillRect(bx,by,bw,bh);ctx.strokeStyle='rgba(53,224,210,.45)';ctx.lineWidth=1;ctx.strokeRect(bx,by,bw,bh);
  ctx.textAlign='left';ctx.fillStyle=C.dim;ctx.font=mono(10);ctx.fillText('TARGET',bx+10*U,by+16*U);
  const t=lock&&enemies.includes(lock.e)?lock.e:null;
  if(t){
    const m=t.m,sc=48*U/m.r,ox=bx+bw*.34,oy=by+bh*.56,yaw=now/1500,c=lock.done?C.red:C.amber;ctx.beginPath();
    const pts=m.v.map(p=>{const w=orient(p,yaw,.35,.2*Math.sin(now/900));return[ox+w[0]*sc,oy-w[1]*sc+w[2]*sc*.12];});
    for(const[i,j]of m.e)line(pts[i],pts[j]);glowStroke(c,1.1*U);
    const v=t.v||viewRel(sub(t.pos)),f=[Math.sin(t.yaw)*Math.cos(t.pitch),Math.sin(t.pitch),Math.cos(t.yaw)*Math.cos(t.pitch)],d=sub(t.pos).map(x=>-x),dl=len(d)||1,asp=Math.acos(clamp((f[0]*d[0]+f[1]*d[1]+f[2]*d[2])/dl,-1,1))*180/Math.PI;
    const tx=bx+bw*.62;ctx.fillStyle=C.text;ctx.font=disp(12);ctx.fillText(m.short.toUpperCase(),tx,by+34*U);
    ctx.fillStyle=C.dim;ctx.font=mono(10);ctx.fillText('RNG '+Math.round(len(v))+' m',tx,by+54*U);ctx.fillText(asp<45?'HEAD-ON':asp>135?'TAIL':'BEAM',tx,by+70*U);ctx.fillText('HULL',tx,by+90*U);
    for(let i=0;i<m.hp;i++){ctx.fillStyle=i<t.hp?c:'rgba(142,162,173,.2)';ctx.fillRect(tx+i*16*U,by+96*U,12*U,7*U);}
    ctx.fillStyle=c;ctx.fillText(lock.done?'LOCKED':Math.round(lock.prog*100)+'%',tx,by+124*U);
    ctx.fillStyle=C.dim;ctx.font=mono(9);ctx.fillText(m.name,bx+10*U,by+bh-10*U);
  }else{ctx.fillStyle='rgba(142,162,173,.6)';ctx.font=mono(11);ctx.textAlign='center';ctx.fillText('NO TARGET',bx+bw/2,by+bh/2+4*U);ctx.font=mono(9);ctx.fillText('say "lock on"',bx+bw/2,by+bh/2+20*U);}
  // front and rear scopes (bottom right)
  const R=46*U,sy=H-18*U-R-12*U;
  for(const[label,sx,aft]of[['FWD',W-18*U-R*3-14*U,false],['AFT',W-18*U-R,true]]){
    ctx.beginPath();ctx.arc(sx,sy,R,0,7);ctx.fillStyle='rgba(4,14,20,.78)';ctx.fill();ctx.strokeStyle='rgba(53,224,210,.45)';ctx.lineWidth=1;ctx.stroke();
    ctx.beginPath();ctx.arc(sx,sy,R*.5,0,7);ctx.strokeStyle='rgba(53,224,210,.15)';ctx.stroke();
    ctx.fillStyle=C.dim;ctx.font=mono(9);ctx.textAlign='center';ctx.fillText(label,sx,sy+R+12*U);
    for(const e of enemies){const v=e.v||viewRel(sub(e.pos)),n=len(v)||1;if((v[2]<0)!==aft)continue;
      const k=Math.sin(Math.acos(clamp(Math.abs(v[2])/n,0,1)));const ex=(aft?-v[0]:v[0]),ey=-v[1],m=Math.hypot(ex,ey)||1;
      ctx.fillStyle=lock&&lock.e===e?(lock.done?C.red:C.amber):C.text;ctx.fillRect(sx+ex/m*k*R*.92-3*U,sy+ey/m*k*R*.92-3*U,6*U,6*U);}
    for(const b of bolts){const v=viewRel(sub(b.p)),n=len(v)||1;if((v[2]<0)!==aft)continue;const k=Math.sin(Math.acos(clamp(Math.abs(v[2])/n,0,1))),ex=aft?-v[0]:v[0],ey=-v[1],m=Math.hypot(ex,ey)||1;
      ctx.fillStyle=C.bolt;ctx.beginPath();ctx.arc(sx+ex/m*k*R*.92,sy+ey/m*k*R*.92,2.5*U,0,7);ctx.fill();}
  }
  // comms line (bottom centre)
  const shown=comm.text.slice(0,Math.floor((now-comm.at)/22)+1),cw=Math.min(W*.42,520*U),cx0=W/2-cw/2,cy0=H-60*U;
  ctx.fillStyle='rgba(4,14,20,.78)';ctx.fillRect(cx0,cy0,cw,40*U);ctx.strokeStyle='rgba(53,224,210,.35)';ctx.strokeRect(cx0,cy0,cw,40*U);
  ctx.textAlign='left';ctx.fillStyle=C.glow;ctx.font=disp(13);ctx.fillText('RD01 ›',cx0+10*U,cy0+25*U);
  ctx.fillStyle=C.text;ctx.font=disp(14);ctx.fillText(shown,cx0+64*U,cy0+25*U,cw-74*U);
  // shield bubble and hit flash
  if(now-hitAt<500){const g=ctx.createRadialGradient(W/2,H/2,H*.2,W/2,H/2,W*.6);g.addColorStop(0,'rgba(255,90,77,0)');g.addColorStop(1,`rgba(255,90,77,${.55*(1-(now-hitAt)/500)})`);ctx.fillStyle=g;ctx.fillRect(0,0,W,H);}
}
// Ship status: shield arcs around the hull outline, then each system with RD01's repair work.
function drawShip(now){
  const x=18*U,y=14*U,w=220*U,h=186*U;ctx.fillStyle='rgba(4,14,20,.78)';ctx.fillRect(x,y,w,h);ctx.strokeStyle='rgba(53,224,210,.45)';ctx.lineWidth=1;ctx.strokeRect(x,y,w,h);
  const col=v=>v<=0?(Math.floor(now/250)%2?C.red:'rgba(255,90,77,.3)'):v<35?C.red:v<65?C.amber:C.glow;
  ctx.textAlign='left';ctx.fillStyle=C.dim;ctx.font=mono(10);ctx.fillText('SHIP',x+10*U,y+16*U);
  // hull outline: a round-bodied freighter seen from above, nose up
  const sx=x+46*U,sy=y+68*U;ctx.beginPath();ctx.ellipse(sx,sy+4*U,17*U,21*U,0,0,7);ctx.moveTo(sx-6*U,sy-16*U);ctx.lineTo(sx-6*U,sy-30*U);ctx.lineTo(sx+6*U,sy-30*U);ctx.lineTo(sx+6*U,sy-16*U);
  ctx.moveTo(sx+15*U,sy-4*U);ctx.lineTo(sx+25*U,sy-6*U);glowStroke(hull<35?C.red:cv.closest('.blue')?'#75b9ff':C.text,1.2*U);
  for(const[k,a0,a1,side]of[['shieldF',-2.5,-.64,'fwd'],['shieldA',.64,2.5,'aft']]){ctx.beginPath();ctx.arc(sx,sy,36*U,a0,a1);glowStroke(col(sys[k]),(angle===side?4:2.2)*U);}
  ctx.fillStyle=C.dim;ctx.font=mono(9);ctx.textAlign='center';ctx.fillText(angle==='even'?'SHIELDS EVEN':angle==='fwd'?'SHIELDS FWD':'SHIELDS AFT',sx,y+h-58*U);
  ctx.fillText('PWR '+(power==='even'?'EVEN':power.toUpperCase()),sx,y+h-44*U);
  const rows=[['HULL',hull,null],['FRONT SH',sys.shieldF,'shieldF'],['AFT SH',sys.shieldA,'shieldA'],['GUNS',sys.guns,'guns'],['ENGINES',sys.engines,'engines'],['JUMP',sys.jump,'jump']];
  ctx.textAlign='left';rows.forEach(([label,v,k],i)=>{const ry=y+34*U+i*24*U,rx=x+96*U,bw=110*U;
    ctx.fillStyle=C.dim;ctx.font=mono(9);ctx.fillText(label,rx,ry);
    ctx.fillStyle='rgba(142,162,173,.18)';ctx.fillRect(rx,ry+4*U,bw,5*U);ctx.fillStyle=col(v);ctx.fillRect(rx,ry+4*U,bw*Math.max(0,v)/100,5*U);
    if(repairing&&repairing.sys===k){ctx.fillStyle=Math.floor(now/300)%2?C.amber:C.text;ctx.textAlign='right';ctx.fillText('RD01 FIXING',rx+bw,ry);ctx.textAlign='left';}});
  if(repairing){ctx.fillStyle=C.amber;ctx.font=mono(9);ctx.fillText('RD01 is busy: no locks',x+10*U,y+h-10*U);}
}
function drawRolling(now){
  ctx.fillStyle='#03070c';ctx.fillRect(0,0,W,H);ctx.textAlign='center';
  ctx.fillStyle=C.dim;ctx.font=mono(13);ctx.fillText('CAR ROLLING · PLAY BY EAR',W/2,H*.16);
  const ls=over?'GAME OVER':lock?(lock.done?'LOCKED':'LOCKING'):bolts.length?'INCOMING':enemies.length?'NO LOCK':'SCANNING';
  ctx.fillStyle=ls==='LOCKED'||ls==='INCOMING'?C.red:ls==='LOCKING'?C.amber:C.glow;ctx.font=disp(54);ctx.fillText(ls,W/2,H*.38);
  ctx.fillStyle=C.text;ctx.font=disp(26);ctx.fillText(`SCORE ${score}  ·  HULL ${Math.round(hull)}%  ·  JUMP ${sys.jump<40?'OUT':Math.floor(charge)+'%'}`,W/2,H*.52);
  ctx.fillStyle=C.glow;ctx.font=disp(28);ctx.fillText('RD01 › '+comm.text,W/2,H*.7,W*.9);
}
let last=0,drawn=0;
function frame(now,visuals){
  if(now-drawn<32)return;const dt=last?Math.min(.05,(now-last)/1000):0;last=now;drawn=now;size();
  step(dt,now);
  const bg=ctx.createLinearGradient(0,0,0,H);bg.addColorStop(0,'#03060c');bg.addColorStop(1,'#060b14');ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
  if(!visuals){drawRolling(now);return;}
  ctx.save();if(now-hitAt<350)ctx.translate(rnd(-6,6)*U,rnd(-4,4)*U);
  drawWorld(now);ctx.restore();drawHud(now);
  if(jumping){const k=1-(jumping-now)/1800;if(k>.75){ctx.fillStyle=`rgba(230,245,255,${(k-.75)*4})`;ctx.fillRect(0,0,W,H);}}
}
function status(){
  const ls=over?'GAME OVER':jumping?'JUMPING':lock?(lock.done?'LOCKED':'LOCKING'):bolts.length?'INCOMING':enemies.length?'NO LOCK':'SCANNING';
  return {score,best:Math.max(best,score),hull:Math.round(hull),state:ls,jump:sys.jump<40?'JUMP DRIVE OUT':charge>=100?'JUMP READY: "PUNCH IT"':`JUMP ${Math.floor(charge)}%`,finished,repairing:repairing?SYS[repairing.sys]:null};
}
say(comm.text,true);
return {cmd,frame,status};
}
