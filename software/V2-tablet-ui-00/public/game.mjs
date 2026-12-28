// RD01 games, played by voice with the droid as co-pilot. Two separate games:
//   BLOCKADE BREAKER (blockade.mjs)  the space game: an outlaw freighter running the Hegemony's blockade.
//   CAR HUNT  "punch buggy": real cars, trucks and buses the camera sees become targets. People,
//            bicycles and motorcycles are never targets. Colours are a rough estimate from the picture.
// Lasers, hits and explosions are pictures and sounds only. The game never moves the car and never
// overrides a real alert (the page ends it). Blockade Breaker never moves the head; car hunt turns it
// toward a car only on "follow it", through the page's normal controls.
// While the car is moving the screen shows no game graphics; the game is played by ear. Full
// graphics when parked or stopped (see visualsAllowed in app.mjs).
import {createBlockade,BLOCKADE_COMMANDS} from './blockade.mjs';

const VEHICLES=new Set(['car','truck','bus']);
const COLOURS=['red','orange','yellow','green','blue','white','silver','black'];
export const GAME_PHRASES=(()=>{
  const p=['start game','play a game','space game','blockade breaker','traffic game','car hunt','end game','game over',
    ...BLOCKADE_COMMANDS,'follow it','stop following'];
  for(const t of ['car','truck','bus']){p.push(`target the ${t}`);for(const c of COLOURS)p.push(`target the ${c} ${t}`);}
  return p;
})();
/** Commands that work during a game without saying the droid's name first. */
const QUICK=/^(lock on|fire|status|next target|follow it|stop following|target the .+)$/;   // car hunt

const pickFrom=(list,last)=>{let l;do l=list[Math.floor(Math.random()*list.length)];while(list.length>1&&l===last);return l;};
const fill=(t,v)=>t.replace(/\{(\w+)\}/g,(_,k)=>v[k]??'');
export const clock=b=>{const h=Math.round((((b%360)+360)%360)/30)%12;return `${h===0?12:h} o'clock`;};
const LINES={
  contact:["Contact! {clock}.","Bogey at {clock}!","Something's coming in at {clock}.","Blip at {clock}. Looks unfriendly."],
  hunter:["Hunter drone, {clock}. Those are sneaky.","Bounty drone at {clock}. I think it's after us.","Drone at {clock}. It wiggles. Lock fast."],
  gunship:["Big one at {clock}! Gunship. Three hits.","Gunship, {clock}. I'm not scared. Much.","That's a gunship at {clock}. Make it count."],
  locked:["Locked!","Lock confirmed!","Got it locked!","Locked on. Your call."],
  hit:["Splashed him!","Direct hit!","Boom! That's {score}.","Got it! Scratch one.","Ha! Did you see that?"],
  damaged:["Hit! It's still flying.","Damaged it. Again!","One more!"],
  miss:["Missed! Lock on first.","You're shooting at stars!","Nothing locked. Say lock on."],
  lost:["Lost the lock! It's weaving.","It shook us off!","Lock broken. Try again."],
  none:["Nothing to lock on to.","Radar's empty.","No targets. Enjoy the view."],
  incoming:["Incoming, {clock}! Break or shields!","Shots from {clock}! Do something!","Missile, {clock}! Move!"],
  dodged:["Nice flying!","Whoa, close one.","Missed us!","They can't touch us."],
  shielded:["Shields took it.","Shields holding!","Bounced right off."],
  hurt:["Ow! Shields at {shields} percent.","We're hit! Shields {shields}.","That one stung. Shields {shields}."],
  streak:["We're on fire! Not literally. I checked.","Three in a row! Who taught you that?","Streak! I'm logging this."],
  wave:["Wave {wave} incoming. Stay sharp.","Here comes wave {wave}.","Wave {wave}. More of them this time."],
  clear:["Sector clear! Score {score}.","All quiet. For now.","Wave down. Catch your breath."],
  over:["Shields gone. Game over. Score {score}.{best}"],
  car:["{what} at {clock}.","Target: {what}, {clock}.","I see a {what} at {clock}."],
  bonus:["That's a {what}! Bonus!","Match! {what}! Triple points!","{what}! That's the one we're hunting!"],
  already:["Already got that one.","That one's toast. Find another."],
  hunt:["New round: hunt {what}s!","Next up: {what}s. Go!","Find me {what}s!"],
};

export function createGame(h){
  // h: page hooks (see app.mjs): report(), mode(), say(text), turn(deg), canTurn(), headDeg(),
  //    sound() -> {ctx,out}|null, holdMic(ms), cameraFrame(), visible(), visuals(), el(id)
  const best=()=>{try{return Number(localStorage.getItem('rd01-game-best'))||0;}catch{return 0;}};
  let g=null,bk=null,last={},nextId=1,raf=0,timer=0,picture=null,nativeSample=null,pictureAt=-Infinity,sampledAt=-Infinity;
  const talk=(kind,v={})=>{const t=fill(pickFrom(LINES[kind],last[kind]),v);last[kind]=t;h.say(t);return t;};

  // ---- sounds (all synthesised here) ----------------------------------------------------
  function sweep(ctx,out,t,{type='sawtooth',from,to,len,level=.18}){
    const o=ctx.createOscillator(),gn=ctx.createGain();o.type=type;o.frequency.setValueAtTime(from,t);o.frequency.exponentialRampToValueAtTime(to,t+len);
    gn.gain.setValueAtTime(level,t);gn.gain.exponentialRampToValueAtTime(.001,t+len);o.connect(gn).connect(out);o.start(t);o.stop(t+len+.02);
  }
  function noise(ctx,out,t,len,{from=3000,to=120,level=.5}={}){
    const n=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*len),ctx.sampleRate),d=n.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
    const s=ctx.createBufferSource(),f=ctx.createBiquadFilter(),gn=ctx.createGain();s.buffer=n;f.type='lowpass';
    f.frequency.setValueAtTime(from,t);f.frequency.exponentialRampToValueAtTime(to,t+len);gn.gain.setValueAtTime(level,t);gn.gain.exponentialRampToValueAtTime(.001,t+len);
    s.connect(f).connect(gn).connect(out);s.start(t);
  }
  const SOUNDS={
    laser:(c,o,t)=>{sweep(c,o,t,{from:2400,to:180,len:.16});sweep(c,o,t+.09,{from:2200,to:160,len:.16,level:.14});return 300;},
    boom:(c,o,t)=>{noise(c,o,t,.9,{from:2600,to:60,level:.6});sweep(c,o,t,{type:'sine',from:140,to:40,len:.6,level:.4});return 900;},
    small:(c,o,t)=>{noise(c,o,t,.25,{from:4000,to:500,level:.35});return 260;},
    beep:(c,o,t)=>{sweep(c,o,t,{type:'square',from:1250,to:1250,len:.05,level:.08});return 60;},
    locked:(c,o,t)=>{sweep(c,o,t,{type:'square',from:1250,to:1250,len:.45,level:.08});sweep(c,o,t,{type:'square',from:1870,to:1870,len:.45,level:.04});return 460;},
    alarm:(c,o,t)=>{for(let i=0;i<3;i++)sweep(c,o,t+i*.18,{type:'square',from:880,to:600,len:.14,level:.09});return 560;},
    shield:(c,o,t)=>{sweep(c,o,t,{type:'sine',from:300,to:1600,len:.35,level:.2});noise(c,o,t,.3,{from:6000,to:2000,level:.15});return 380;},
    hurt:(c,o,t)=>{noise(c,o,t,.5,{from:1200,to:80,level:.6});sweep(c,o,t,{from:220,to:55,len:.5,level:.3});return 520;},
    whoosh:(c,o,t)=>{noise(c,o,t,.5,{from:600,to:3000,level:.25});return 520;},
  };
  function play(name){const s=h.sound();if(!s)return;const ms=SOUNDS[name](s.ctx,s.out,s.ctx.currentTime+.02);if(ms>250)h.holdMic(ms);}

  // ---- game state ----------------------------------------------------------------------
  function start(kind){
    if(h.allowed&&!h.allowed())return;
    stop(true);
    g={kind,score:0,shields:100,wave:0,streak:0,targets:[],lock:null,follow:false,incoming:null,nextSpawn:performance.now()+2500,
       scored:new Map(),lastCall:0,hunt:null,huntUntil:0,effects:[],shake:0};
    if(kind==='space')bk=createBlockade(cv,{say:h.say,sound:h.sound,holdMic:h.holdMic});
    else{h.say("Car hunt! I'll call out cars. Say lock on, then fire.");newHunt();}
    play('whoosh');
    clearInterval(timer);timer=setInterval(tick,100);cancelAnimationFrame(raf);raf=requestAnimationFrame(draw);
  }
  function stop(quiet=false){
    if(!g)return;clearInterval(timer);cancelAnimationFrame(raf);
    if(bk){const st=bk.status();if(!quiet)h.say(`Game over. Score ${st.score}.`+(st.score>=st.best&&st.score>0?' New best!':''));bk=null;g=null;render();return;}
    if(!quiet)h.say(`Game over. Score ${g.score}.`+(g.score>best()?' New record!':''));
    if(g.score>best())try{localStorage.setItem('rd01-game-best',String(g.score));}catch{}
    g=null;render();
  }
  // ---- traffic targets: tracks built from the droid's detections ------------------------
  function trackCars(now){
    const r=h.report(),obs=(r?.observations??[]).filter(o=>VEHICLES.has(o.name)&&o.box);
    const fov=66,head=h.headDeg()??0,seen=new Set();
    for(const o of obs){
      const b=o.bearing_deg??(((head+(o.box.x+o.box.w/2-.5)*fov)%360)+360)%360;
      let t=g.targets.find(t=>t.name===o.name&&!seen.has(t.id)&&Math.abs(((b-t.bearing+540)%360)-180)<12);
      if(!t){t={id:nextId++,name:o.name,bearing:b,hp:1,colour:null,born:now,called:false};g.targets.push(t);}
      t.verified=Number.isFinite(o.bearing_deg);t.bearing=b;t.box=o.box;t.seen=now;seen.add(t.id);
      if(picture&&now-pictureAt<1500)t.colour=colourOf(o.box)??t.colour;
    }
    g.targets=g.targets.filter(t=>now-t.seen<2000);
    if(g.lock&&!g.targets.some(t=>t.id===g.lock.id)){g.lock=null;talk('lost');}
    // Call out a new car now and then, never more than one every 4 seconds.
    const fresh=g.targets.find(t=>!t.called&&now-t.born>600&&!g.scored.has(t.id));
    if(fresh&&now-g.lastCall>4000){fresh.called=true;g.lastCall=now;talk('car',{what:describe(fresh),clock:clock(fresh.bearing)});}
    if(now>g.huntUntil)newHunt();
  }
  const describe=t=>(t.colour?t.colour+' ':'')+t.name;
  function newHunt(){
    const what=pickFrom(COLOURS.filter(c=>c!=='orange'))+' '+pickFrom(['car','car','car','truck']);
    g.hunt=what;g.huntUntil=performance.now()+90000;talk('hunt',{what});
  }
  // A rough colour from the middle of the car's box: body panels, not windows or road. An estimate.
  const work=document.createElement('canvas');work.width=160;work.height=90;const wctx=work.getContext('2d',{willReadFrequently:true});
  function colourOf(box){
    const x=Math.floor((box.x+box.w*.3)*160),y=Math.floor((box.y+box.h*.45)*90),w=Math.max(1,Math.floor(box.w*.4*160)),hh=Math.max(1,Math.floor(box.h*.25*90));
    let d;
    try{
      d=nativeSample?nativeSample(x/160,y/90,w/160,hh/90):wctx.getImageData(x,y,w,hh).data;
    }catch{return null;}
    if(!d)return null;
    let r=0,gg=0,b=0,n=0;for(let i=0;i<d.length;i+=4){r+=d[i];gg+=d[i+1];b+=d[i+2];n++;}if(!n)return null;r/=n*255;gg/=n*255;b/=n*255;
    const max=Math.max(r,gg,b),min=Math.min(r,gg,b),v=max,s=max?(max-min)/max:0;
    if(s<.22)return v>.72?'white':v>.33?'silver':'black';
    let hue=max===r?((gg-b)/(max-min))%6:max===gg?(b-r)/(max-min)+2:(r-gg)/(max-min)+4;hue=(hue*60+360)%360;
    return hue<18||hue>=330?'red':hue<42?'orange':hue<70?'yellow':hue<170?'green':hue<260?'blue':'red';
  }
  // Share the page's decoded canvas. Only the page handles transport, fallback
  // and expiry. Keep the original presentation time when sampling the same frame.
  function samplePicture(now){
    const frame=h.cameraFrame?.();
    if(!frame||now-frame.at>=1500){
      nativeSample=picture=null;pictureAt=sampledAt=-Infinity;return;
    }
    nativeSample=frame.sample;
    picture=frame.canvas;pictureAt=frame.at;
    if(nativeSample)return;
    if(pictureAt>sampledAt&&now-sampledAt>=500){
      wctx.drawImage(picture,0,0,160,90);
      sampledAt=pictureAt;
    }
  }

  // ---- the game clock -------------------------------------------------------------------
  function tick(){
    if(!g)return;const now=performance.now();
    if(bk){if(bk.status().finished){stop(true);return;}render();return;}
    {
      samplePicture(now);
      trackCars(now);
    }
    if(g.lock&&!g.lock.done){
      const t=g.targets.find(t=>t.id===g.lock.id);
      if(!t)g.lock=null;
      else if(now>=g.lock.at){g.lock.done=true;play('locked');talk('locked');}
      else if(now>=g.lock.beep){play('beep');g.lock.beep=now+Math.max(90,(g.lock.at-now)/4);}
    }
    aim(now);render();
  }
  // Only explicit follow on this completed lock can request motion.
  function cancelFollow(){if(g)g.follow=false;}
  function aim(now){
    if(!g.follow)return;
    const t=g.targets.find(t=>t.id===g.lock?.id);
    if(!g.lock?.done||!h.canFollow()||!t?.verified||now-t.seen>500){cancelFollow();return;}
    if(!h.canTurn()||now<(g.aimAt??0))return;
    const head=h.headDeg();
    if(head===null||Math.abs(((t.bearing-head+540)%360)-180)<10)return;
    h.turn(Math.round(t.bearing/5)*5%360);g.aimAt=now+1500;
  }

  // ---- voice ------------------------------------------------------------------------------
  function lockOn(t){
    cancelFollow();
    if(!t){talk('none');return;}
    g.lock={id:t.id,at:performance.now()+900,beep:0,done:false};
  }
  function best4(){return [...g.targets].filter(t=>!g.scored.has(t.id))[0];}
  function fire(){
    play('laser');
    const t=g.lock?.done&&g.targets.find(t=>t.id===g.lock.id);
    if(!t){g.streak=0;talk('miss');return;}
    g.effects.push({kind:'laser',id:t.id,until:performance.now()+260});
    if(g.scored.has(t.id)){talk('already');return;}
    const what=describe(t),match=g.hunt&&what===g.hunt;
    g.scored.set(t.id,true);g.score+=match?300:100;g.lock=null;g.streak++;
    setTimeout(()=>play('boom'),180);g.effects.push({kind:'boom',id:t.id,box:t.box,until:performance.now()+900});
    if(match){talk('bonus',{what});g.huntUntil=performance.now()+4000;}else talk('hit',{score:g.score});
  }
  /** Returns true when the phrase belongs to the game. */
  function phrase(text){
    if(['start game','play a game','space game','blockade breaker'].includes(text)){start('space');return true;}
    if(text==='traffic game'||text==='car hunt'){start('traffic');return true;}
    if(!g)return false;
    if(text==='end game'||text==='game over'){stop();return true;}
    if(bk){if(BLOCKADE_COMMANDS.includes(text)){bk.cmd(text);return true;}if(/^target the /.test(text)){h.say('Real cars are for car hunt.');return true;}return false;}
    if(text==='lock on'){lockOn(g.lock&&!g.lock.done?null:g.targets.find(t=>t.id===g.lock?.id)??best4());return true;}
    if(text==='next target'){const list=g.targets.filter(t=>!g.scored.has(t.id));const i=list.findIndex(t=>t.id===g.lock?.id);lockOn(list[(i+1)%list.length]);return true;}
    if(text==='fire'){fire();return true;}
    if(text==='status'){h.say(`Score ${g.score}.`+(g.hunt?` Hunting ${g.hunt}s.`:''));return true;}
    if(text==='follow it'){
      const t=g.targets.find(t=>t.id===g.lock?.id);
      g.follow=false;
      if(!h.canFollow())h.say('Following needs parked mode, verified heading and head controls.');
      else if(!g.lock?.done||!t?.verified||performance.now()-t.seen>500)h.say('Lock onto a car with a verified direction first.');
      else{g.follow=true;h.say('Follow enabled.');}
      return true;
    }
    if(text==='stop following'){g.follow=false;h.say('Okay, not following.');return true;}
    const m=/^target the (?:(\w+) )?(car|truck|bus)$/.exec(text);
    if(m){
      const want=g.targets.filter(t=>t.name===m[2]&&(!m[1]||t.colour===m[1])&&!g.scored.has(t.id));
      if(!want.length){h.say(`I don't see a ${m[1]?m[1]+' ':''}${m[2]}.`);return true;}
      lockOn(want[0]);h.say(`Targeting the ${describe(want[0])}.`);return true;
    }
    return false;
  }

  // ---- drawing ----------------------------------------------------------------------------
  const cv=h.el('game-canvas'),ctx=cv.getContext('2d');
  function render(){
    const on=Boolean(g),vis=on&&h.visuals();
    h.el('game-help').className='steps grow game-help '+(!on?'idle':bk?'space':'hunt');
    h.el('follow-help').hidden=!on||!!bk||!h.canFollow();
    h.el('game-audio').hidden=!on||vis;
    if(bk){const st=bk.status();
      h.el('game-score').textContent=String(st.score);h.el('game-best').textContent=String(st.best);
      h.el('game-shields').style.width=st.hull+'%';h.el('game-shields').className=st.hull<=35?'low':'';
      h.el('game-wave').textContent=st.jump+(st.repairing?` · RD01 FIXING ${st.repairing.toUpperCase()}`:'');
      h.el('game-lock').textContent=st.state;h.el('game-lock').className='pill '+(['LOCKED','INCOMING','GAME OVER'].includes(st.state)?'bad':st.state==='LOCKING'?'hold':'');
      h.el('game-end').disabled=false;h.el('game-shields-label').textContent='HULL';return;}   // it draws its own moving screen
    h.el('game-shields-label').textContent='SHIELDS';
    h.el('game-score').textContent=on?String(g.score):'—';h.el('game-best').textContent=String(best());
    h.el('game-shields').style.width=(on?g.shields:0)+'%';h.el('game-shields').className=on&&g.shields<=25?'low':'';
    h.el('game-wave').textContent=!on?'Say "RD, start game" or "RD, car hunt"':`HUNT: ${g.hunt?.toUpperCase()??'—'}S`;
    h.el('game-lock').textContent=!on?'NO GAME':g.lock?.done?'LOCKED':g.lock?'LOCKING…':g.targets.length?`${g.targets.length} CONTACT${g.targets.length>1?'S':''}`:'SCANNING';
    h.el('game-lock').className='pill '+(!on?'none':g.lock?.done?'bad':g.lock?'hold':'');
    h.el('game-audio').hidden=!on||vis;
    for(const b of ['game-space','game-traffic'])h.el(b).disabled=false;h.el('game-end').disabled=!on;
  }
  function draw(now){
    raf=requestAnimationFrame(draw);
    if(bk){bk.frame(now,h.visuals()&&h.visible());return;}   // keeps playing by ear on other screens
    if(!g||!h.visible())return;
    const w=cv.clientWidth,hh=cv.clientHeight;if(cv.width!==w||cv.height!==hh){cv.width=w;cv.height=hh;}
    ctx.clearRect(0,0,w,hh);
    if(!h.visuals())return;                                   // moving: no game graphics
    const shake=now<g.shake?(Math.random()-.5)*12:0;ctx.save();ctx.translate(shake,shake*.6);
    drawTraffic(now,w,hh);
    ctx.restore();
    g.effects=g.effects.filter(e=>now<e.until);
  }
  function bracket(x,y,s,now,colour,spin){
    ctx.save();ctx.translate(x,y);ctx.rotate(spin);ctx.strokeStyle=colour;ctx.lineWidth=3;ctx.shadowColor=colour;ctx.shadowBlur=12;
    for(let i=0;i<4;i++){ctx.rotate(Math.PI/2);ctx.beginPath();ctx.moveTo(s,s*.45);ctx.lineTo(s,s);ctx.lineTo(s*.45,s);ctx.stroke();}
    ctx.restore();
  }
  function lockVisual(x,y,size,now){
    if(!g.lock)return;
    const left=Math.max(0,g.lock.at-now),total=g.kind==='space'?2000:900,k=g.lock.done?0:Math.min(1,left/total);
    const colour=g.lock.done?'#ff4d4d':'#ffb428';
    bracket(x,y,size*(1+k*1.6),now,colour,g.lock.done?now/600:k*Math.PI);
    if(g.lock.done){ctx.fillStyle='#ff4d4d';ctx.font=`bold ${Math.round(size*.45)}px sans-serif`;ctx.textAlign='center';ctx.fillText('LOCKED',x,y-size*1.4);}
  }
  function lasers(x,y,w,hh,now){
    for(const e of g.effects)if(e.kind==='laser'){
      const k=1-(e.until-now)/260;ctx.strokeStyle='#ff3b3b';ctx.lineWidth=5;ctx.shadowColor='#ff3b3b';ctx.shadowBlur=16;
      for(const sx of [w*.08,w*.92]){ctx.beginPath();ctx.moveTo(sx,hh);ctx.lineTo(sx+(x-sx)*k,hh+(y-hh)*k);ctx.stroke();}
      ctx.shadowBlur=0;
    }
  }
  function explode(x,y,e,now){
    const k=1-(e.until-now)/900;ctx.save();
    for(let i=0;i<26;i++){const a=i*2.4,r=k*90*(.5+(i%5)/5);ctx.fillStyle=i%3?'#ffb428':'#ff5a2a';ctx.globalAlpha=1-k;ctx.beginPath();ctx.arc(x+Math.cos(a)*r,y+Math.sin(a)*r,6*(1-k)+2,0,7);ctx.fill();}
    ctx.globalAlpha=(1-k)*.6;ctx.fillStyle='#fff3c0';ctx.beginPath();ctx.arc(x,y,40*(1-k),0,7);ctx.fill();ctx.restore();
  }
  function drawTraffic(now,w,hh){
    ctx.fillStyle='#02090b';ctx.fillRect(0,0,w,hh);
    if(picture&&now-pictureAt<1500){const s=Math.min(w/picture.width,hh/picture.height),pw=picture.width*s,ph=picture.height*s;if(nativeSample){
      ctx.clearRect((w-pw)/2,(hh-ph)/2,pw,ph);
    }else{ctx.globalAlpha=.85;ctx.drawImage(picture,(w-pw)/2,(hh-ph)/2,pw,ph);ctx.globalAlpha=1;}var ox=(w-pw)/2,oy=(hh-ph)/2,W=pw,H=ph;}
    else{ox=0;oy=0;W=w;H=hh;ctx.fillStyle='#8fb0b0';ctx.font='20px sans-serif';ctx.textAlign='center';ctx.fillText('Waiting for the camera picture',w/2,hh/2);}
    for(const t of g.targets){
      if(!t.box)continue;const x=ox+(t.box.x+t.box.w/2)*W,y=oy+(t.box.y+t.box.h/2)*H,s=Math.max(24,Math.min(t.box.w*W,t.box.h*H)*.5);
      const done=g.scored.has(t.id),hunted=g.hunt&&describe(t)===g.hunt;
      ctx.strokeStyle=done?'rgba(143,176,176,.6)':hunted?'#ffb428':'#35e0d2';ctx.lineWidth=2;ctx.strokeRect(ox+t.box.x*W,oy+t.box.y*H,t.box.w*W,t.box.h*H);
      ctx.fillStyle=ctx.strokeStyle;ctx.font='bold 16px sans-serif';ctx.textAlign='left';ctx.fillText((done?'✕ ':'')+describe(t).toUpperCase(),ox+t.box.x*W+4,oy+t.box.y*H-6);
      if(g.lock?.id===t.id){lockVisual(x,y,s,now);lasers(x,y,w,hh,now);}
    }
    for(const e of g.effects)if(e.kind==='boom'&&e.box)explode(ox+(e.box.x+e.box.w/2)*W,oy+(e.box.y+e.box.h/2)*H,e,now);
  }
  h.el('game-space').addEventListener('click',()=>{h.unlock();start('space');});
  h.el('game-traffic').addEventListener('click',()=>{h.unlock();start('traffic');});
  h.el('game-end').addEventListener('click',()=>stop());
  render();
  return {traffic:()=>g?.kind==='traffic',phrase,cancelFollow,stop:()=>stop(true),quick:text=>bk?BLOCKADE_COMMANDS.includes(text):Boolean(g)&&QUICK.test(text),active:()=>Boolean(g),pause:reason=>{if(g){h.say(reason);stop(true);}}};
}
