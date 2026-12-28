// Navigation decisions use monotonic tablet time. The phone's stamp is an
// identity, never a clock to subtract from a tablet timestamp.
import {dist} from './socal.mjs';
export class Guidance {
  constructor(){
    this.last=null;
    this.nextRetry=0;
    this.spoken=new Set();
    this.pause();
  }
  pause(){
    this.misses=0;
    this.candidate=null;
  }
  match(route,d,p,fix,now){
    const radius=Math.max(35,fix.precision*1.75);
    const previous=this.last;
    const elapsed=previous?Math.max(0,now-previous.now)/1000:0;
    if(previous&&dist(previous.p,p)>80*elapsed+radius+30){
      this.pause();
      return {lost:true,status:'Checking position'};
    }
    // Keep a GPS jump at an overpass from snapping to the return leg.
    const ahead=previous?Math.max(110,elapsed*62+radius):250;
    const hit=route.nearest(p,d,ahead,fix.speed>=3?fix.course:null);
    if(hit.err<=radius){
      this.last={p,now};this.pause();
      return {lost:false,d:Math.max(d,hit.d)};
    }
    if(this.candidate&&now-this.candidate.now>8000)this.pause();
    if(this.candidate&&dist(this.candidate.p,p)>80*(now-this.candidate.now)/1000+radius)this.pause();
    if(!this.misses)this.since=now;
    this.candidate={p,now};this.misses++;
    const retry=this.misses>=3&&now-this.since>=2500&&now>=this.nextRetry&&fix.precision<=30;
    if(retry)this.nextRetry=now+15000;
    return {lost:true,status:'Off route',retry};
  }
  cue(turn,d,speed,say){
    if(!turn||!say)return;
    const remaining=Math.max(0,turn.d-d);
    const fast=Number.isFinite(speed)?Math.min(40,speed):0;
    const near=remaining<=Math.max(45,fast*4);
    const arrive=turn.kind==='Arrive';
    if(arrive?remaining>20:remaining>Math.max(220,fast*16))return;
    const id=turn.d+'/',key=id+(near?'near':'early');
    if(this.spoken.has(key)||this.spoken.has(id+'near'))return;
    const action=turn.kind==='Ramp'?'Take the ramp':turn.kind==='U-turn'?'Make a U-turn':'Turn '+turn.kind.toLowerCase();
    const feet=Math.max(100,Math.round(remaining*3.28084/100)*100);
    const prefix=near?'':feet>=1200?'In about '+(remaining/1609.344).toFixed(1)+' miles, ':'In about '+feet+' feet, ';
    if(say(arrive?'You are near your destination.':prefix+action+' onto '+turn.road+'.')!==false)this.spoken.add(key);
  }
}

// One subject, a short lifetime, no transcript or camera frames. Ask the live
// source again when the pilot follows up.
export class FollowUp{
  ask(text,now){
    if(text==='what about now')return this.until>now?this.subject:null;
    if(/^(what do you see|what changed|do you see .+|can you see .+|where is .+|morning report|system check|status)$/.test(text)){
      this.subject=text;this.until=now+30000;
    }else this.until=0;
    return text;
  }
}
export function tripReport(trip){
  if(!trip)return 'No completed trips yet.';
  return 'Your last trip was '+trip.mi.toFixed(1)+' miles in '+Math.round(trip.minutes)+' minutes.'+
    (trip.gap?' Part of the trip was missing.':Number.isFinite(trip.eff)?' '+trip.eff.toFixed(1)+' miles per kilowatt hour.':'');
}
export function checks({online,controller,picture,car,simulation}){
  if(!online)return 'Waiting for the droid. No live checks yet.';
  const head=!controller?'Controller unavailable':controller.faults?.length?'Head fault':
    !controller.reference_valid?'Heading unverified':'Head referenced';
  const vehicle=simulation?'Simulation':!car?.fitted?'No adapter':
    car.link!=='ok'||!(Number.isFinite(car.age_ms)&&car.age_ms>=0&&car.age_ms<1500)?'Vehicle offline':
    car.values_assumed!==false||car.simulated?'Vehicle unverified':'Vehicle linked';
  return head+'. '+(picture?'Video live':'Waiting for video')+'. '+vehicle+'.';
}
