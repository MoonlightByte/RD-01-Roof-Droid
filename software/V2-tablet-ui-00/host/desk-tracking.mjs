// Short-lived angular observations only. No identity or image history.
import {CAMERA_FOV_DEG} from '../public/copilot.mjs';
const wrap=d=>((d%360+540)%360)-180;
const limit=(v,m)=>Math.max(-m,Math.min(m,v));
const mid=d=>d.x+d.w/2-.5;
const confirmed=t=>t.hits>=3;

export class DeskTracking {
  constructor(){
    this.tracks=[];this.frame=null;this.focus=null;this.search=null;this.next=0;
  }
  sample(f,yaw){
    const at=f.published_mono_ms,prev=this.frame;
    if(prev&&prev.source===f.source&&prev.sequence===f.sequence)return;
    if(prev&&(prev.source!==f.source||f.sequence<prev.sequence||at<prev.at||at-prev.at>850)){
      this.tracks=[];this.focus=this.search=null;
    }
    this.frame={source:f.source,sequence:f.sequence,at};
    const boxes=f.detections.filter(d=>d.name==='person'&&d.confidence>=.65);
    // Compare absolute bearings so turning the camera doesn't look like
    // somebody walking. Match nearest pairs once each, across the zero mark.
    const bearings=boxes.map(d=>wrap(yaw+mid(d)*CAMERA_FOV_DEG));
    const pairs=[];
    for(const t of this.tracks){
      if(at-t.at>600)continue;
      bearings.forEach((b,i)=>{
        const distance=Math.abs(wrap(b-t.bearing));
        if(distance<=14)pairs.push({t,i,distance});
      });
    }
    const matched=new Set(),used=new Set();
    for(const {t,i} of pairs.sort((a,b)=>a.distance-b.distance)){
      if(matched.has(t)||used.has(i))continue;
      matched.add(t);used.add(i);
      Object.assign(t,{at,bearing:bearings[i],box:boxes[i],hits:t.hits+1});
    }
    this.tracks=this.tracks.filter(t=>matched.has(t)||confirmed(t)&&at-t.at<=400);
    bearings.forEach((bearing,i)=>{
      if(!used.has(i))this.tracks.push({at,bearing,box:boxes[i],hits:1});
    });
    const group=this.tracks.filter(confirmed);
    const seen=group.filter(t=>matched.has(t));
    if(!seen.length)return;
    const span=group.map(t=>wrap(t.bearing-yaw));
    const offset=(Math.min(...span)+Math.max(...span))/2;
    const raw=wrap(yaw+offset),old=this.focus,dt=old?at-old.at:0;
    const steady=dt>0&&dt<=500&&old.count===group.length&&Math.abs(wrap(raw-old.raw))<=16;
    const box=seen.reduce((a,b)=>a.box.h>b.box.h?a:b).box;
    // A close person can fill the frame. Movement of one shoulder can
    // shift the box several degrees even when the person is stationary.
    const broad=group.length===1&&box.w>=.55;
    const band=group.length>1?7:broad?14:11;
    // A 12 degree/s walk only moves 0.6 degrees per frame at 20 Hz.
    // Accumulate a short, non-overlapping observation window before applying
    // the one-degree noise floor. Never carry velocity through a pause or turn.
    const step=steady?wrap(raw-old.raw):0;
    const reversed=steady&&old.direction&&step*old.direction<0;
    const reset=!steady||reversed||step===0||Math.abs(step)*1000>24*dt;
    const anchor=reset?{at,raw}:old.anchor;
    const spanMs=at-anchor.at;
    const ready=spanMs>=150;
    const delta=wrap(raw-anchor.raw);
    const direction=Math.sign(delta);
    const rate=ready?delta*1000/spanMs:0;
    const drift=ready&&Math.abs(delta)>=1&&Math.abs(rate)>=5&&Math.abs(rate)<=24;
    const hold=!reset&&!ready;
    const run=hold?old.run:drift?(old.direction===direction?old.run+1:1):0;
    // Use lead only after the measured world bearing moves consistently.
    // A single change of box size or a turn of the camera is not a walk.
    const walking=run>=(broad?3:2);
    const speed=hold ? old.rate : drift ? .55*old.rate+.45*rate : 0;
    const bearing=steady?wrap(old.bearing+(walking ? .72:.40)*wrap(raw-old.bearing)):raw;
    const outside=Math.abs(offset)>=band;
    const beyond=outside?(steady&&Math.sign(offset)===Math.sign(old.offset)?old.beyond+1:1):0;
    this.focus={at,raw,bearing,offset,box,band,beyond,run,anchor:ready?{at,raw}:anchor,
      direction:hold?old.direction:drift?direction:0,rate:speed,
      speed:walking?speed:0,walking,count:group.length};
    if(this.search)this.next=0;
    this.search=null;
    return this.focus;
  }
  status(now){
    if(this.search)return {state:'searching',direction:this.search.sign>0?'right':'left',people:0};
    const n=this.focus&&now-this.focus.at<=450?this.focus.count:0;
    return {state:n?'visible':'waiting',people:n};
  }
  // Called only for supervised Desk motion, with fresh vision and authority
  // either to start a pan or to redirect an acknowledged automatic pan.
  aim(now,yaw,target){
    const f=this.focus;
    if(!f||now<this.next)return;
    const age=now-f.at;
    if(age<=450){
      if(this.frame.at!==f.at)return;
      const offset=wrap(f.bearing-yaw);
      const movingAway=f.walking&&Math.sign(f.speed)===Math.sign(offset);
      const lead=movingAway?limit(f.speed*.32,5):0;
      const error=wrap(offset+lead);
      const deg=wrap(yaw+limit(error,32));
      if(target==null){
        // Hold framing until two observations agree on an edge, or a
        // consistent walk is taking the person out of the central area.
        if(!(movingAway&&Math.abs(f.offset)>=(f.band===14?13:7))&&
           (f.beyond<2||Math.abs(offset)<f.band-2))return;
      }else{
        // Let a reasonable endpoint settle. Only redirect a running pan
        // for real movement, including braking an overshooting search.
        const miss=Math.abs(wrap(deg-target));
        if(miss<(f.walking?5:f.band))return;
      }
      this.next=now+(f.walking?350:650);
      return {deg,kind:'follow',text:f.count===1?'Following one person':'Centering '+f.count+' people'};
    }
    // Require actual missing frames. A delayed feed must never start a sweep.
    const leaving=Math.abs(f.speed)>=5||Math.abs(f.offset)>=16;
    // A brief dropout during a stationary pose should not start a sweep.
    if(this.frame.at-f.at<(leaving?500:1350))return;
    if(!this.search&&this.tracks.some(t=>t.at===this.frame.at))return;
    if(!this.search){
      if(age>2000){this.focus=null;return;}
      const drift=Math.abs(f.speed)>=5?f.speed:f.offset;
      const sign=Math.sign(drift)||1;
      const directed=leaving;
      // Short, finite search. With no exit direction check both flanks.
      const paths=directed?[40,80]:[16,-16];
      this.search={sign,until:now+9000,steps:paths.map(d=>wrap(f.raw+sign*d))};
    }
    if(target!=null)return;
    const s=this.search;
    // At a search waypoint let a new candidate finish confirmation before
    // crossing the next sector. A noisy candidate cannot prolong the sweep.
    if(now<s.until&&this.tracks.some(t=>t.at===this.frame.at))return;
    if(now>=s.until||!s.steps.length){
      this.focus=this.search=null;return;
    }
    const deg=s.steps.shift();
    s.sign=Math.sign(wrap(deg-yaw))||s.sign;
    this.next=now+350;
    return {deg,kind:'search',text:s.sign>0?'Searching right':'Searching left'};
  }
}
