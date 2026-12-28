// Restarts a controller that stays in HARD_FAULT, and keeps a record of faults.
// The Pico accepts a restart only from a hard fault with every output off
// (Motion 09 release 7). Release 6 ignores the request.
import {appendFileSync,readFileSync,statSync,writeFileSync} from 'node:fs';

const waits=[10000,60000,300000];
// DRV_STATUS short bits: s2ga, s2gb, s2vsa, s2vsb. Never retry into a short.
const shorted=0x3c;

export function faultLog(path,limit=200000){
  return entry=>{
    try{
      if(statSync(path,{throwIfNoEntry:false})?.size>limit){
        const lines=readFileSync(path,'utf8').trimEnd().split('\n');
        writeFileSync(path,lines.slice(-Math.ceil(lines.length/2)).join('\n')+'\n',{mode:0o600});
      }
      appendFileSync(path,JSON.stringify({wall:new Date().toISOString(),...entry})+'\n',{mode:0o600});
    }catch{/* a full or read-only card must not stop the station */}
  };
}

export class FaultRecovery{
  constructor({clock,restart=null,log=()=>{},record=()=>{}}){
    Object.assign(this,{clock,restart,log,record});
    this.boot=null;this.since=null;this.tries=0;this.asked=null;this.from=[];
    this.healthy=null;this.noted=null;this.state='idle';
  }
  // able=false records faults and never asks for a restart.
  update(c,motor,able=true){
    const now=this.clock();
    if(!c||c.age_ms>350)return;
    const mine=motor?.boot===c.boot?motor:null;
    if(c.boot!==this.boot){
      // Only our own restart carries a driver's Motion Off to the new boot.
      if(this.boot&&this.asked?.boot===this.boot&&now-this.asked.at<15000){
        this.from.push(this.boot);this.log('Controller restarted after a fault');
      }else{this.from=[];this.tries=0;}
      this.boot=c.boot;this.since=this.asked=this.healthy=null;
    }
    this.note(c,mine,now);
    if(c.state!=='HARD_FAULT'){
      this.since=null;this.state='idle';
      this.healthy??=now;
      if(now-this.healthy>=600000)this.tries=0;
      return;
    }
    this.healthy=null;this.since??=now;
    const phase=mine?.recovery?.phase,driver=c.faults?.includes('driver');
    // The controller retries a silent driver by itself. A restart only delays it.
    if(driver&&(!mine||['waiting','checking'].includes(phase))){this.state='waiting';return;}
    if(mine&&(mine.raw&shorted)){this.state='short';return;}
    if(!able){this.state='logging';return;}
    if(this.tries>=waits.length){this.state='stopped';return;}
    this.state='restarting';
    const hot=mine?.overtemp||mine?.otpw;
    const wait=hot?Math.max(300000,waits[this.tries]):waits[this.tries];
    if(now-(this.asked?.at??this.since)<wait||hot&&!(c.temperature_c<40))return;
    this.tries++;this.asked={boot:c.boot,at:now};
    this.log('Asked the controller to restart after a fault · try '+this.tries+' of '+waits.length);
    this.record({event:'restart',boot:c.boot,attempt:this.tries});
    this.restart?.(c.boot);
  }
  // One line for each new fault, once the driver pages of this boot are in,
  // and one when it goes away.
  note(c,motor,now){
    const key=c.faults?.length?c.boot+'/'+c.state+'/'+c.faults.join():null;
    if(!key){
      if(this.noted?.done)this.record({event:'recovered',boot:c.boot,state:c.state,uptime_ms:c.uptime_ms,
        temperature_c:c.temperature_c,recovery:motor?.recovery});
      this.noted=null;return;
    }
    if(this.noted?.key!==key)this.noted={key,at:now,done:false};
    if(this.noted.done&&now-this.noted.at>=300000){
      this.noted.at=now;
      this.record({event:'still',boot:c.boot,faults:c.faults,uptime_ms:c.uptime_ms,temperature_c:c.temperature_c,
        first_error:motor?.first_error,recovery:motor?.recovery});
    }
    if(this.noted.done||!(motor?.startup&&motor.recovery)&&now-this.noted.at<6000)return;
    this.noted.done=true;
    this.record({event:'fault',boot:c.boot,state:c.state,faults:c.faults,uptime_ms:c.uptime_ms,
      temperature_c:c.temperature_c,hall_ready:c.hall_ready,sensors_valid:c.sensors_valid,
      driver:motor&&{raw:motor.raw,overtemp:motor.overtemp,first_error:motor.first_error,
        startup:motor.startup,recovery:motor.recovery}});
  }
  snapshot(){return {state:this.state,tries:this.tries,limit:waits.length,from:[...this.from]};}
}
