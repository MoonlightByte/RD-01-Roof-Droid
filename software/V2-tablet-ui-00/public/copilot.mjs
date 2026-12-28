// Horizontal field of view used to turn an image position into a bearing.
// ASSUMED from the AI Camera's published 78.3 degree diagonal; replace after calibration.
export const CAMERA_FOV_DEG=66;

/** Turns the store's detections (boxes already in fractions of the frame, 0..1) into direction-only observations. A person overlapping a bicycle
 *  is reported as a "possible cyclist"; nothing here estimates distance. */
export function observations(camera,controller,now,confirmed=null){
  if(!camera||!camera.inference_valid||now-camera.published_mono_ms>1500||now-camera.published_mono_ms< -100)return [];
  // `confirmed` holds the classes the sealed store has seen in three recent frames.
  const list=camera.detections.filter(d=>d.confidence>=.65&&(!confirmed||Object.hasOwn(confirmed,d.name))).map(d=>({...d,used:false}));
  const out=[];
  for(const p of list.filter(d=>d.name==='person'))for(const b of list.filter(d=>d.name==='bicycle'&&!d.used)){
    if(p.used||p.x+p.w<b.x||b.x+b.w<p.x)continue;
    const x=Math.min(p.x,b.x),y=Math.min(p.y,b.y);p.used=b.used=true;
    out.push({name:'possible cyclist',confidence:Math.min(p.confidence,b.confidence),x,y,w:Math.max(p.x+p.w,b.x+b.w)-x,h:Math.max(p.y+p.h,b.y+b.h)-y});
  }
  for(const d of list)if(!d.used)out.push({name:d.name,confidence:d.confidence,x:d.x,y:d.y,w:d.w,h:d.h});
  const yaw=controller?.reference_valid&&controller.sensors_valid&&!controller.faults?.length&&Number.isFinite(controller.yaw_deg)?controller.yaw_deg:null;
  return out.map(d=>({name:d.name,confidence:d.confidence,box:{x:d.x,y:d.y,w:d.w,h:d.h},
    bearing_deg:yaw===null?null:((yaw+(d.x+d.w/2-.5)*CAMERA_FOV_DEG)%360+360)%360,age_ms:now-camera.published_mono_ms}));
}

// API v1 also works with a Pi that only returns final observations.
export function readVision(r) {
  const cam=r.status.camera;
  if(!Object.hasOwn(r,'vision_v1'))return cam.status==='observing'?r.observations:[];
  const f=r.vision_v1;
  if(!f||cam.status!=='observing')return [];
  if(!Number.isFinite(r.generated_mono_ms)||!Number.isFinite(f.published_mono_ms)||
     !Array.isArray(f.detections)||f.detections.length>32||!cam.counts)throw Error('Invalid camera frame');
  for(const b of f.detections){
    if(typeof b?.name!=='string'||![b.confidence,b.x,b.y,b.w,b.h].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||
       b.w===0||b.h===0||b.x+b.w>1.000001||b.y+b.h>1.000001)throw Error('Invalid detection');
  }
  return observations({...f,inference_valid:true},r.status.controller,r.generated_mono_ms,cam.counts);
}

// Speak each person's own bearing from the droid's forward mark. While
// panning or unreferenced, only the position within the image is known.
function spokenPosition(item,referenced){
  if(!item)return '';
  if(referenced&&Number.isFinite(item.bearing_deg)){
    const signed=(item.bearing_deg+540)%360-180;
    const degrees=Math.round(Math.abs(signed)/5)*5;
    if(degrees===0)return 'straight ahead';
    if(degrees===180)return 'directly behind me';
    return 'about '+degrees+' degrees to my '+(signed<0?'left':'right');
  }
  const b=item.box,x=b?.x+b?.w/2;
  if(!Number.isFinite(x))return '';
  return x<.4?'on the left of the picture':x>.6?'on the right of the picture':'near the center of the picture';
}

export function describeScene(r,elapsed,readySince){
  const cam=r?.status?.camera,c=r?.status?.controller,age=r?.camera?.frame_age_ms;
  if(cam?.status!=='observing'||!Number.isFinite(age)||age<0||!Number.isFinite(elapsed)||
     elapsed<0||age+elapsed>1000)return 'My camera has no fresh picture.';
  const referenced=c?.state==='READY'&&c.reference_valid&&c.sensors_valid&&!c.reference_warning&&
    !c.faults?.length&&Number.isFinite(c.yaw_deg)&&Number.isFinite(c.age_ms)&&c.age_ms>=0&&
    c.age_ms+elapsed<=500&&Number.isFinite(readySince)&&r.generated_mono_ms-age>readySince;
  const items=r.observations??[];
  const people=items.filter(o=>o.name==='person'||o.name==='possible cyclist')
    .sort((a,b)=>(a.box?.x??0)-(b.box?.x??0));
  const counts=cam.counts??{};
  const n=counts.person??0;
  const other=Object.entries(counts).filter(([name,count])=>name!=='person'&&count>0)
    .map(([name,count])=>count===1?'a '+name:count+' '+(name==='bus'?'buses':name+'s'));
  if(!n&&!other.length)return 'Nothing in view.';
  const at=item=>spokenPosition(item,referenced);
  if(!n){
    const where=at(items[0]);
    // Tie a direction to its object, never to an unrelated count.
    const subject=items[0]?.name;
    const names=other.join(' and ');
    if(!where||!counts[subject])return 'I see '+names+'.';
    if(other.length===1&&counts[subject]===1)return 'I see '+names+' '+where+'.';
    return 'I see '+names+'. One '+subject+' is '+where+'.';
  }
  let answer=n===1?'I see one person':'I see '+n+' people';
  if(people.length===n){
    const places=people.map(at);
    if(n===1&&places[0])answer+=' '+places[0];
    else if(n===2&&places.every(Boolean))answer+=places[0]===places[1]?
      ', both '+places[0]:', one '+places[0]+' and one '+places[1];
    else if(n>2&&places.every(Boolean)){
      const distinct=[...new Set(places)];
      if(distinct.length===1)answer+=', all '+distinct[0];
      else answer+='. The leftmost is '+places[0]+' and the rightmost is '+places.at(-1);
    }
  }
  return answer+'.'+(other.length?' I also see '+other.join(' and ')+'.':'');
}

// Continuity within a camera view, never a person's identity or a distance.
// Associate each new box once with the nearest similar box in the previous frame.
export class ViewTracks {
  constructor(){this.serial=0;this.clear();}
  clear(){this.items=[];this.at=null;this.yaw=null;}
  update(items,at,yaw){
    if(!Number.isFinite(at)||!items.length){this.clear();return items;}
    if(at<this.at||at-this.at>850||yaw===null&&this.yaw!==null||
       this.yaw===null&&yaw!==null||Math.abs((yaw-this.yaw+540)%360-180)>10)this.clear();
    const pool=new Set(this.items);
    const next=items.map(item=>{
      const b=item.box;
      let match=null,best=.14;
      for(const old of pool){
        const a=old.box;
        if(old.name!==item.name||Math.max(a.w,b.w)>2*Math.min(a.w,b.w)||
            Math.max(a.h,b.h)>2*Math.min(a.h,b.h))continue;
        const diff=Math.hypot(a.x-b.x+(a.w-b.w)/2,a.y-b.y+(a.h-b.h)/2);
        if(diff<best){best=diff;match=old;}
      }
      pool.delete(match);
      return {...item,id:match?.id??++this.serial,hits:match?match.hits+Number(at!==this.at):1};
    });
    this.at=at;this.yaw=yaw;this.items=next;
    return next;
  }
}

// Vehicle inputs only describe where to look. No actuator or control lease here.
// The existing adapter's gear values remain provisional outside simulation.
const current=x=>Number.isFinite(x)&&x>=0&&x<=1500;
export function watchCue(car,simulation){
  if(car?.link!=='ok'||car.simulated===true&&!simulation||!Number.isFinite(car.age_ms)||car.age_ms<0||car.age_ms>1500||
     (!(simulation&&car.simulated===true)&&car.values_assumed!==false))return null;
  if(car.age&&(!current(car.age.gear)||!current(car.gear==='R'?car.age.reverse:car.age.stalk)))return null;
  if(car.gear==='R'&&(car.reverse===false||car.age&&car.reverse!==true))return null;
  if(car.gear!=='R'&&(car.hazards||car.reverse===true))return null;
  if(car.gear==='R')return {name:'Reverse',angle:180,view:'rear'};
  // A direction request is independent of vehicle speed, including a stopped
  // car or a missing speed PID. Reverse supersedes a turn signal.
  if(!['D','N','P'].includes(car.gear))return null;
  // Aim at the crosswalk the car will drive over. A 90 degree look goes past it:
  // see V2-crosswalk-view-00. The 66 degree picture still reaches 73 or 68 out.
  // `turn` outlasts the lever, which springs back while the lamp still flashes.
  const side=car.turn??car.indicator;
  // At road speed a signal is a lane change: look beside the car instead.
  const lane=car.turn_fast??car.speed_kph>=55;
  if(side==='left')return lane?{name:'Left lane',angle:270,view:'left'}:{name:'Left turn',angle:320,view:'left'};
  if(side==='right')return lane?{name:'Right lane',angle:90,view:'right'}:{name:'Right turn',angle:35,view:'right'};
  return null;
}

export function describeWatch(cue,heading,items,ready){
  if(!cue)return '';
  if(!ready||!Number.isFinite(heading)||Math.abs((heading-cue.angle+540)%360-180)>12)
    return cue.name+' · '+cue.view+' view unconfirmed';
  const person=items.find(o=>['person','possible cyclist','bicycle','motorcycle'].includes(o.name));
  return cue.name+' · '+(person?person.name+' in '+cue.view+' view':cue.view+' camera view');
}

// Local operational history only. No heading, images, audio, identities or token.
export function journal(storage){
  const key='rd01-log-v1';
  let rows=[];
  try{
    const saved=JSON.parse(storage.getItem(key));
    if(Array.isArray(saved))rows=saved.filter(r=>Number.isFinite(r?.wall_ms)&&typeof r.text==='string').slice(-64);
  }catch{}
  return {rows,add(text){
    rows.push({wall_ms:Date.now(),text});
    if(rows.length>64)rows.shift();
    try{storage.setItem(key,JSON.stringify(rows));}catch{}
  }};
}

// The offline Pi can restart with yesterday's date. Translate event ages
// to the screen clock, leaving motor deadlines and local history alone.
export function alignEventTimes(report,localNow){
  if(!Number.isFinite(localNow)||!Number.isFinite(report.generated_mono_ms))return;
  for(const e of [...(report.events??[]),...(report.sleep_watch?.sightings??[])]){
    if(!Number.isFinite(e.mono_ms)||e.mono_ms<0||e.mono_ms>report.generated_mono_ms)continue;
    e.wall_ms=Math.round(localNow-(report.generated_mono_ms-e.mono_ms));
  }
}

// A read-only hint for the pilot. Never used by Companion or the motion API.
// An assumed vehicle decode can describe the camera image, never its physical
// direction. Even in a verified view, a detection is not clearance or range.
export class RoadWatch {
  constructor(){this.reset();}
  reset(){this.key=null;this.track=null;this.last=null;this.spoken=null;this.view=null;}
  update(r,items,delay=0,simulation=false){
    this.view=null;
    const now=r.generated_mono_ms,car=r.car,c=r.status.controller,frame=r.vision_v1;
    const suppress=()=>{this.reset();return {line:'',speech:''};};
    if(!Number.isFinite(now)||!Number.isFinite(delay)||delay<0||delay>500||
       !car||car.link!=='ok'||!current(car.age_ms)||!current(car.age_ms+delay)||
       (car.simulated===true||r.simulation===true)&&!(simulation&&car.simulated&&r.simulation)||
       car.hazards||!['D','R'].includes(car.gear))return suppress();
    const sim=simulation&&r.simulation===true&&car.simulated===true;
    const fresh=k=>current(car.age?.[k])&&current(car.age[k]+delay);
    if((!sim||car.age)&&(!fresh('gear')||!fresh(car.gear==='R'?'reverse':'stalk')))return suppress();
    const reverse=car.gear==='R';
    if(reverse&&car.reverse!==true&&!(sim&&car.reverse===undefined)||
       !reverse&&(car.reverse===true||!['left','right'].includes(car.turn??car.indicator)))return suppress();
    const cue=watchCue(car,sim);
    const side=reverse?'rear':car.turn??car.indicator;
    const label=cue?.name??(reverse?'Reverse input':side==='left'?'Left input':'Right input');
    const key=[side,!!cue,c?.boot,frame?.source].join('/');
    if(this.key!==key||now<this.last||now-this.last>1000){this.reset();this.key=key;this.start=now;}
    this.last=now;
    const wait=()=>{this.track=null;return {line:label+' · view unconfirmed',speech:''};};
    const age=r.camera?.frame_age_ms,at=frame?.published_mono_ms??now-age;
    if(!c||!Number.isFinite(c.age_ms)||c.age_ms<0||c.age_ms+delay>350||c.faults?.length||
       !['READY','HALTED','UNHOMED'].includes(c.state)||r.status.camera.status!=='observing'||
       !Number.isFinite(age)||age<0||age+delay>500||!Number.isFinite(at)||at<=this.start||
       at>now||now-at+delay>500){
      this.start=now;return wait();
    }
    const object=items.find(o=>['person','possible cyclist','bicycle','motorcycle'].includes(o.name)&&
      o.confidence>=.65&&Number.isFinite(o.age_ms)&&o.age_ms>=0&&o.age_ms+delay<=500);
    const heading=c.state==='READY'&&c.sensors_valid&&c.reference_valid&&!c.reference_warning?c.yaw_deg:null;
    // A fresh, steady picture taken after this signal. PersonAlert builds on it.
    this.view={key,side,at,heading,sequence:frame?.sequence};
    const aligned=cue&&Number.isFinite(heading)&&Math.abs((heading-cue.angle+540)%360-180)<=12;
    const view=aligned?side+' view':'camera view';
    const idle={line:label+' · '+(aligned?side+' camera view':'view unconfirmed'),speech:''};
    if(!object){this.track=null;return idle;}
    const id=object.name+'/'+object.id+'/'+view;
    const prev=this.track;
    if(!prev||prev.id!==id||at<prev.at||at-prev.at>500){
      this.track={id,at,sequence:frame?.sequence,confirmed:false};return idle;
    }
    if(at>prev.at&&(frame?.sequence===undefined||frame.sequence!==prev.sequence)){
      this.track={id,at,sequence:frame?.sequence,confirmed:true};
    }
    if(!this.track.confirmed)return idle;
    const words=object.name+' in '+view;
    return {line:label+' · '+words,speech:this.spoken===words?'':words};
  }
  announced(words){this.spoken=words;}
}

// "Person on the left" while a turn signal is on. People in a crosswalk are small
// in the picture, and the owner prefers a false alarm to a miss. This accepts much
// weaker sightings than the rest of the app and asks for two in the same place.
// Below 25% over a third of empty street photos alarm. See V2-crosswalk-view-00.
// It never reports an empty crosswalk.
const PERSON_CUT=.25,SIGHTINGS=2,PEOPLE=['person','bicycle','motorcycle'],MEMORY_MS=1250,HOLD_MS=1000;
export class PersonAlert {
  constructor(){this.reset();}
  reset(){this.key=null;this.tracks=[];this.at=null;this.spoken=null;this.lastSeen=-Infinity;}
  /** `view` is RoadWatch.view for this report: null unless the picture can be trusted. */
  update(r,view){
    const none={text:'',side:'',speech:''},now=r.generated_mono_ms;
    if(!view||view.side==='rear'){
      // Keep nothing across a cancelled signal, a head turn or a stale picture.
      this.tracks=[];this.at=null;
      return none;
    }
    if(this.key!==view.key){this.reset();this.key=view.key;}
    if(now-this.lastSeen>3000)this.spoken=null;
    const found=(r.vision_v1?.detections??[]).filter(d=>PEOPLE.includes(d.name)&&d.confidence>=PERSON_CUT);
    if(this.at===null||view.at>this.at){
      this.at=view.at;
      const pool=new Set(this.tracks);
      for(const d of found){
        const x=d.x+d.w/2,y=d.y+d.h/2;let match=null,best=.1;
        for(const t of pool){const gap=Math.hypot(t.x-x,t.y-y);
          if(gap<best&&(t.name==='person')===(d.name==='person')&&Math.max(t.h,d.h)<2*Math.min(t.h,d.h)){best=gap;match=t;}}
        pool.delete(match);
        if(!match)this.tracks.push(match={seen:[]});
        Object.assign(match,{x,y,h:d.h,name:d.name});match.seen.push(view.at);
      }
      for(const t of this.tracks)t.seen=t.seen.filter(at=>view.at-at<=MEMORY_MS);
      this.tracks=this.tracks.filter(t=>t.seen.length);
    }
    const sure=this.tracks.filter(t=>{
      if(t.seen.length>=SIGHTINGS)t.sure=true;
      return t.sure&&view.at-t.seen.at(-1)<=HOLD_MS;
    });
    if(!sure.length)return none;
    this.lastSeen=now;
    const where=t=>{
      if(!Number.isFinite(view.heading))return 'in camera view';
      const b=((view.heading+(t.x-.5)*CAMERA_FOV_DEG+540)%360+360)%360-180;
      return b< -18?'left':b>18?'right':'ahead';
    };
    // Speak about the side the car is turning to, then the largest person.
    const list=sure.map(t=>({side:where(t),h:t.h,name:t.name})).sort((a,b)=>
      (b.side===view.side)-(a.side===view.side)||(b.name==='person')-(a.name==='person')||b.h-a.h);
    const {side,name}=list[0],many=name==='person'&&list.filter(t=>t.side===side&&t.name===name).length>1;
    const text=(many?'People':name[0].toUpperCase()+name.slice(1))+(['left','right'].includes(side)?' on the '+side:' '+side);
    return {text,side,speech:this.spoken===side?'':text};
  }
  announced(side){this.spoken=side;}
}
