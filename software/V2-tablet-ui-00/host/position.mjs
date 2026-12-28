// Droid-side dead reckoning. The FW03 STEP ISR wraps phase in the configured
// positive direction. Commissioning uses a separate file and a provisional
// startup origin. It never changes the Pico's reference_valid or calibration.
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
export const TURN=9680; // FW03 gearing.hpp: 200 * 8 * 121 / 20
const wrap=n=>((n%TURN)+TURN)%TURN;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const phase=n=>count(n)&&n<TURN;
const reachable=(delta,pulses)=>Math.min(delta,TURN-delta)<=pulses&&(pulses-delta)%2===0;
const valid=r=>r?.schema===1&&r.turn===TURN&&/^[0-9a-f]{8}$/.test(r.boot)&&
  phase(r.raw)&&phase(r.position)&&count(r.total)&&reachable(r.raw,r.total)&&count(r.time)&&typeof r.anchored==='boolean';

export class HeadPosition{
  constructor(file,clock=monotonicMs,commissioning=false){
    this.commissioning=commissioning;
    this.file=file;this.clock=clock;this.seen=-Infinity;this.written=-Infinity;
    try{
      const saved=JSON.parse(readFileSync(file,'utf8'));
      if(valid(saved)&&(!commissioning||(saved.commissioning===true&&saved.anchored===true&&count(saved.passes)&&
        ['startup','hall','reference'].includes(saved.anchor))))this.record=saved;
      else if(commissioning)this.unreadable=true;
    }catch(e){if(commissioning&&e.code!=='ENOENT')this.unreadable=true;}
  }
  update(sample,c){
    if(this.unreadable||!sample||!c||sample.boot!==c.boot||!/^[0-9a-f]{8}$/.test(sample.boot)||!count(c.uptime_ms)||!phase(sample.raw)||!count(sample.total)||
       !count(sample.time)||Math.abs(sample.time-c.uptime_ms)>500)return false;
    const {boot,time,raw,total,yaw}=sample;
    const previous=this.record,same=previous?.boot===boot;
    if(same&&(time<=previous.time||total<previous.total))return false;
    const pulses=total-(same?previous.total:0);
    const delta=wrap(raw-(same?previous.raw:0));
    // Net signed movement must be reachable with that many STEP rises.
    if(!reachable(delta,pulses))return false;
    const anchored=c.reference_valid&&c.sensors_valid&&!c.faults.length&&
      Number.isInteger(yaw)&&yaw>=0&&yaw<360000;
    // The new boot's raw counter starts at zero. A Pi-only restart keeps
    // the same counter, so subtract the saved phase rather than double-count.
    let position=anchored?wrap(Math.round(yaw*TURN/360000)):wrap((previous?.position??0)+delta);
    let anchor=previous?.anchor,passes=same?previous.passes:0,corrected=false;
    if(this.commissioning){
      // The first stationary reading is zero. Subsequent Pi process starts
      // subtract the recorded raw phase. A Pico reboot starts its phase at 0.
      if(!previous){position=0;anchor='startup';}
      if(sample.passes!==undefined){
        if(!count(sample.passes)||sample.passes<passes||
           (sample.passes===0?sample.centre!==-1:!phase(sample.centre)))return false;
        if(sample.passes>passes){
          position=wrap(raw-sample.centre);anchor='hall';corrected=true;
        }
        passes=sample.passes;
      }
      if(anchored){position=wrap(Math.round(yaw*TURN/360000));anchor='reference';}
    }
    const vehicle=this.commissioning||anchored||Boolean(previous?.anchored);
    const changed=!same||pulses!==0||position!==previous.position||vehicle!==previous.anchored||
      anchor!==previous.anchor||corrected;
    this.seen=this.clock();
    this.record={schema:1,turn:TURN,boot,time,raw,total,position,anchored:vehicle,
      ...(this.commissioning?{commissioning:true,passes,anchor}:{})};
    this.dirty=changed||this.dirty;
    // Commit immediately at startup and corrections, periodically during
    // travel, and again on the first quiet sample, without wearing flash at idle.
    if(this.dirty&&(!changed||!same||corrected||this.seen-this.written>=(this.commissioning?250:1000)))this.save();
    return true;
  }
  save(){
    if(!this.record||!this.dirty)return;
    try{
      writeFileSync(this.file+'.tmp',JSON.stringify(this.record)+'\n',{mode:0o600,flush:true});
      renameSync(this.file+'.tmp',this.file);
      this.dirty=false;this.written=this.clock();this.failed=false;
    }catch{if(!this.failed)console.warn('Head position could not be saved');this.failed=true;}
  }
  report(c){
    const r=this.record;
    if(!r)return this.unreadable?{fresh:false,storage_error:true,yaw_deg:null}:null;
    const fresh=c?.boot===r.boot&&this.clock()-this.seen<2500;
    const angle=Math.round(r.position*360000/TURN)/1000;
    const confirmed=fresh&&c.reference_valid&&c.sensors_valid&&Number.isFinite(c.yaw_deg);
    return {basis:r.anchored?'vehicle':'relative',angle_deg:confirmed?c.yaw_deg:angle,
      yaw_deg:confirmed?c.yaw_deg:r.anchored?angle:null,source:!fresh?'last':confirmed?'reference':'steps',
      ...(this.commissioning?{anchor:r.anchor,hall_passes:r.passes,step_count:r.total,commissioning:true}:{}),
      fresh,storage_error:Boolean(this.failed)};
  }
}
