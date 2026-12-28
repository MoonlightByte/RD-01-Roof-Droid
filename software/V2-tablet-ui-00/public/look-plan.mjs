// Pure observation model. No adapter, motor, speaker, camera or network interface.
// The normal referenced YAW path is distinct from the commissioning SWEEP.
export const V=18, A=36, DEFAULT_MARGIN=0.60; // 0.10 simulated settling + 0.50 provisional reserve
const valid=Number.isFinite;
const requireFinite=(...n)=>{ if(!n.every(valid)) throw new RangeError('Finite inputs required'); };
export function signed(x){return ((x%360)+540)%360-180}
export function path(delta,v=0) {
  requireFinite(delta,v);
  if(Math.abs(v)>V) throw new RangeError('Invalid rate');
  // Move toward the target relative to the projected stop. This also handles
  // reversing or braking past a very near target before returning.
  const s=Math.sign(delta-v*Math.abs(v)/(2*A))||Math.sign(v)||1;
  const u=v*s, d=s*delta;
  const peak=Math.min(V,Math.sqrt(Math.max(0,A*d+u*u/2)));
  const up=Math.max(0,(peak-u)/A);
  const cruise=peak ? Math.max(0,(d-(2*peak*peak-u*u)/(2*A))/peak):0;
  const down=peak/A;
  return {seconds:up+cruise+down,at(t){
    requireFinite(t); t=Math.max(0,t);
    if(t>=up+cruise+down) return {x:delta,v:0};
    if(t<up) return {x:s*(u*t+A*t*t/2),v:s*(u+A*t)};
    if(t<up+cruise) return {x:delta-s*(peak*peak/(2*A)+peak*(up+cruise-t)),v:s*peak};
    const tail=up+cruise+down-t;
    return {x:delta-s*A*tail*tail/2,v:s*A*tail};
  }};
}
export function reach(seconds,margin=DEFAULT_MARGIN) {
  requireFinite(seconds,margin);
  if(margin<0) throw new RangeError('Negative margin');
  const t=Math.max(0,seconds-margin);
  return Math.min(180,t<=2*V/A ? A*t*t/4 : V*(t-V/A));
}
export function deltaTo(target,heading,v=0) {
  const d=signed(target-heading);
  return d===-180&&v>=0 ? 180:d;
}
// Current tablet assumption. Calibrate the exact active H.264 crop on the mount.
// All bearings are vehicle-relative. No information about distance or occlusion.
export const HFOV=66, EDGE_GUARD=5, LANE_BEARING=45;
export function coverage({heading=0,rate=0,target,bearing=target,hfov=HFOV,guard=EDGE_GUARD,margin=DEFAULT_MARGIN}){
  requireFinite(heading,rate,target,bearing,hfov,guard,margin);
  if(hfov<=0||hfov>=180||guard<0||guard>=hfov/2||margin<0)throw RangeError('Invalid optics or timing');
  const d=deltaTo(target,heading,rate),p=path(d,rate);
  // Split at any change of direction. Find first entry on each monotonic
  // segment, including the bearing's neighboring revolutions at the wrap.
  function first(radius){
    if(Math.abs(signed(heading-bearing))<=radius)return 0;
    const stop=Math.abs(rate)/A;
    const breaks=[0,Math.min(stop,p.seconds),p.seconds];
    for(let i=1;i<breaks.length;i++){
      let lo=breaks[i-1],hi=breaks[i];
      const from=p.at(lo).x,to=p.at(hi).x,sign=Math.sign(to-from);
      if(!sign)continue;
      const sep=sign*signed(heading+from-bearing);
      const travel=sep<=-radius?-radius-sep:360-radius-sep;
      if(travel>Math.abs(to-from)+1e-8)continue;
      for(let j=0;j<40;j++){
        const mid=(lo+hi)/2;
        if(sign*(p.at(mid).x-from)>=travel)hi=mid;else lo=mid;
      }
      return margin+hi;
    }
    return null;
  }
  return {edge:first(hfov/2),inside:first(hfov/2-guard),center:first(0),settled:p.seconds?p.seconds+margin:0};
}
export function laneYaw(hfov=HFOV){
  requireFinite(hfov);
  if(hfov<=2*EDGE_GUARD||hfov>=180)throw RangeError('Invalid field');
  return Math.min(30,Math.max(0,LANE_BEARING-hfov/2+EDGE_GUARD));
}
const quant=(arr,p)=>[...arr].sort((a,b)=>a-b)[Math.floor((arr.length-1)*p)];
// Supply a separate instance per consenting driver. Persist only bounded summaries
// under opaque local keys. A day, place and orientation are never inferred from OBD.
export class History {
  constructor(records=[]) {this.rows=[];for(const r of records)this.observe(r)}
  observe({type,key,id,seconds,outcome,verified,uncertainty=0,day}){
    if(!verified||!key||!id||!Number.isInteger(day)||day<0||!valid(uncertainty)||uncertainty<0||
       uncertainty>.6||this.rows.some(r=>r.id===id)||!valid(seconds)||seconds<0||seconds>600)return false;
    if(type==='departure'?!['rear','forward'].includes(outcome):
       type!=='window'||!['reverse','stopped','rolling','lane'].includes(outcome))return false;
    this.rows.push({type,key,id,seconds,outcome,verified:true,uncertainty,day});
    this.rows=this.rows.slice(-384);return true;
  }
  recent(type,key,day){
    return this.rows.filter(r=>r.type===type&&r.key===key&&r.day<=day&&day-r.day<=60)
      .sort((a,b)=>a.day-b.day).slice(-20);
  }
  likelyRear({place,orientation,band,day,departure,parked}){
    if(!place||!band||orientation!=='nose-in'||!parked||!departure)return false;
    const r=this.recent('departure',JSON.stringify([place,orientation,band]),day);
    // Count wrong predictions as well as correct ones. No cold start guess.
    return r.length>=5&&new Set(r.map(x=>x.day)).size>=3&&r.filter(x=>x.outcome==='rear').length/r.length>=.8&&
      r.slice(-2).every(x=>x.outcome==='rear');
  }
  window(kind,day){
    const rows=this.recent('window',kind,day).filter(r=>r.outcome===kind);
    if(rows.length<5)return null;
    return quant(rows.map(r=>Math.max(0,r.seconds-r.uncertainty)),.2);
  }
}
// Return an observation for logging only. Caller must supply fresh, independently
// validated inputs. Unavailable feedback never implies that the target was reached.
export function decide(h,f){
  const halt=(why)=>({action:'HOLD',why});
  const brake=(why)=>({action:Math.abs(f.rate)>.01?'BRAKE':'HOLD',why});
  if(f.enabled!==true||f.override||f.fault||f.referenced!==true||f.feedbackValid!==true||
     ![f.heading,f.rate,f.headAge].every(valid)||Math.abs(f.rate)>V||f.headAge<0||f.headAge>.35)return halt('no motion authority');
  if(f.fresh!==true||f.conflict||f.cancelled||!valid(f.elapsed)||f.elapsed<0)return brake('expired, cancelled or inconsistent cue');
  const margin=f.margin??DEFAULT_MARGIN,hfov=f.hfov??HFOV;
  if(!valid(margin)||margin<0||!valid(hfov)||hfov<=2*EDGE_GUARD||hfov>=180)return brake('invalid timing or optics');
  if(f.gear==='D'&&f.reverse===true || f.gear==='R'&&f.parked===true || f.hazards===true&&f.gear==='D')
    return brake('inconsistent direction or hazards');
  const attempt=(action,target,bearing,why,seconds=null)=>{
    const d=deltaTo(target,f.heading,f.rate);
    if(Math.abs(d)<=1&&Math.abs(f.rate)<.1)return halt('at modeled target');
    const view=coverage({heading:f.heading,rate:f.rate,target,bearing,hfov,margin});
    return {action:d*f.rate>0?'CONTINUE':action,target,bearing,travel:path(d,f.rate).seconds,view,
      remaining:seconds===null?null:Math.max(0,seconds-f.elapsed),why};
  };
  if(f.gear==='P'&&f.kind==='departure'&&h.likelyRear(f))
    return attempt('PREPOSITION',180,180,'verified departure pattern');
  // The estimate describes possible dwell. Never veto fresh reverse evidence
  // just because the driver has exceeded a historical window.
  if(f.gear==='R'&&f.reverse===true)
    return attempt('REAR',180,180,'confirmed reverse still active',h.window('reverse',f.day));
  if(f.gear!=='D'||!['stopped','rolling','lane'].includes(f.kind)||![-1,1].includes(f.side))
    return brake('no matching intent');
  const side=f.side,along=signed(f.heading)*side;
  if(Math.abs(along)>90||f.indicating!==true)return brake('outside forward sector or indication ended');
  const seconds=h.window(f.kind,f.day);
  if(f.kind==='lane'){
    const minimum=laneYaw(hfov);
    const angle=Math.max(minimum,Math.min(30,seconds===null?0:reach(seconds,margin)));
    if(along>=angle-1e-6&&Math.abs(signed(f.heading-LANE_BEARING*side))<=hfov/2-EDGE_GUARD+1e-6)
      return brake('lane bearing already in frame');
    if(along>=angle||along< -30)return brake('glance limit');
    return attempt('GLANCE',side*angle,side*LANE_BEARING,'bounded lane glance while indicated',seconds);
  }
  const budget=seconds===null?null:seconds-f.elapsed-margin;
  if(budget===null){
    const angle=f.kind==='stopped'?90:Math.min(75,90-hfov/2+EDGE_GUARD);
    if(along>=angle)return brake('side look complete');
    return attempt('SIDE',angle*side,90*side,'active direction with no learned duration',seconds);
  }
  for(let angle=90;angle>=15;angle-=5){
    const x=deltaTo(angle*side,f.heading,f.rate);
    if(x*side<0)continue;
    if(path(x,f.rate).seconds<=budget+1e-6)
      return attempt(angle===90?'SIDE':'PARTIAL',angle*side,90*side,'fits remaining turn window',seconds);
  }
  return brake('no remaining turn window');
}
