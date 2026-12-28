import {ControllerClock} from '../../V2-firmware-01/candidate/host/src/controller-clock.mjs';
import {LineDecoder,decodeLine,encodeLine,parseTelemetry} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
export const pages=[["active", "bench_commissioned_RAM", "persisted_commissioned", "state_id", "fault_mask", "scan_mask", "evidence_mask", "sequence_stage"], ["windows_set", "on_negative", "off_negative", "on_positive", "off_positive", "tolerance_steps", "home_speed_mdeg_s", "approach_positive"], ["uart_address", "rsense_milliohm_declared", "run_ma_requested", "hold_ma_requested", "microsteps", "stealthchop", "irun_CS", "ihold_CS"], ["hall_active", "hall_ready", "hall_overflow", "hall_age_ms", "phase_count", "emitted_total", "reference_valid", "yaw_mdeg"], ["GCONF_actual", "CHOPCONF_actual", "PWMCONF_actual", "IFCNT_actual", "register_match", "IHOLD_IRUN", "record_code", "positive_dir_high"], ["scan_done", "on_phase", "off_phase", "on_count", "off_count", "session_active", "window_ack", "direction_ack"], ["scan_done", "on_phase", "off_phase", "on_count", "off_count", "session_active", "window_ack", "direction_ack"], ["DRV_STATUS_cached", "otpw_count", "driver_status_ok", "ot_latched", "communication_latched", "SG_RESULT", "SG_available", "SG_age_ms"]];
pages.push(['GCONF_actual','CHOPCONF_actual','PWMCONF_actual','IFCNT_actual','register_match','valid_mask','failed_reg','cause']);
pages.push(['present','now_ms','sampled_at_ms','hall_ready','hall_overflow','phase_count','emitted_total','first_fault_bit']);
pages.push(['raw','total','centre','passes','position','active','moving','flags']);
pages.push(['speed','rise','brake','floor','confirm','streak','reason','sg']);
pages.push(['revision','curve','max_speed','max_accel','max_steps','timeout_ms','irun','ihold']);
pages.push(['bus_fault','register','received_bytes','request_echo','failure_ms','lamp_allowed','lamp_session','journal_schema']);
export function explainDriver(reply){
 if(reply.page!==8)throw Error('Driver diagnostics unavailable (requires fw02)');
 const f=reply.fields, keys=pages[8].slice(0,4), regs=[0,108,112,2];
 const count=[0,1,3,7,15].indexOf(f.valid_mask);
 const complete=count===4, skipped=f.cause===3||f.cause===4;
 if(count<0||![0,1].includes(f.register_match)||reply.accepted!==Boolean(f.register_match)||
    (complete ? f.failed_reg!==-1||f.cause!==0 :
     reply.accepted||(skipped ? count!==0||f.failed_reg!==-1 :
     ![1,2].includes(f.cause)||f.failed_reg!==regs[count])))throw Error('Inconsistent driver diagnostic');
 return {outcome:complete?(reply.accepted?'match':'configuration mismatch'):['','timeout','CRC','invalid config','unsafe state'][f.cause],
   valid:Object.fromEntries(keys.slice(0,count).map(k=>[k,f[k]])),
   first_failed:f.failed_reg===-1?null:keys[count],register:f.failed_reg};
}
export function decodeSetup(line){const p=decodeLine(line);if(p.length!==14||p[1]!=='S'||!(/^[0-9a-f]{8}$/i).test(p[2])||!p.slice(3).every(v=>/^-?\d+$/.test(v)))throw Error('Invalid setup response');const nums=p.slice(3).map(Number);if(!nums.every(Number.isSafeInteger)||nums[0]<0||nums[0]>0x7fffffff||![0,1].includes(nums[1])||nums[2]<-1||nums[2]>13)throw Error('Setup response range');return {boot:p[2].toLowerCase(),sequence:nums[0],accepted:nums[1]===1,page:nums[2],values:nums.slice(3),fields:nums[2]>=0?Object.fromEntries(pages[nums[2]].map((k,j)=>[k,nums[j+3]])):null};}
export class CommissionClient {
 constructor({send,clock=()=>Number(process.hrtime.bigint()/1000000n),nonce,timeout=500}){this.send=send;this.now=clock;this.clock=new ControllerClock(clock,nonce);this.timeout=timeout;this.sequenceNumber=0;this.boot=null;this.pending=null;this.chain=Promise.resolve();this.lastTelemetry=null;this.cancelled=false;this.trace=[];this.decoder=new LineDecoder(line=>this.ingest(line));}
 bytes(b){this.decoder.push(b);}
 ingest(line){this.trace.push({direction:'rx',line,at:this.now()});if(this.clock.reply(line)){if(this.pending?.kind==='clock')this.pending.resolve(this.clock.proof);return;}try{const p=decodeSetup(line);if(this.pending?.kind==='setup'&&p.boot===this.boot&&p.sequence===this.pending.sequence)this.pending.resolve(p);return;}catch{}try{const t=parseTelemetry(line);const at=this.clock.sampledAt(t);if(at!==null)this.lastTelemetry={...t,received_at:this.now(),sampled_at:at};}catch{}}
 async wait(kind,line,sequence){if(this.pending)throw Error('Concurrent transport transaction');let timer;const p=new Promise((resolve,reject)=>{this.pending={kind,sequence,resolve,reject};timer=setTimeout(()=>reject(Error('Controller reply timeout; no automatic retry')),this.timeout);});p.catch(()=>{});this.trace.push({direction:'tx',line:line.trim(),at:this.now()});try{await this.send(line);return await p;}finally{clearTimeout(timer);this.pending=null;}}
 request(op,args=[]){const run=async()=>{if(this.cancelled&&op!=='ABORT'&&op!=='READ')throw Error('Operator cancelled this CLI session');if(!/^[A-Z]+$/.test(op)||args.length>6||!args.every(n=>Number.isInteger(n)&&n>=-2147483648&&n<=4294967295))throw Error('Setup request arguments');const proof=await this.wait('clock',this.clock.probe());if(this.boot&&this.boot!==proof.boot)throw Error('Controller reboot: reopen commissioning explicitly');this.boot=proof.boot;const deadline=this.clock.commandDeadline(this.boot);if(deadline===null)throw Error('Fresh clock proof required');if(this.sequenceNumber>=0x7fffffff)throw Error('Reopen session: sequence exhausted');this.sequenceNumber=Math.max(this.sequenceNumber,this.lastTelemetry?.last_command_seq??0);const sequence=++this.sequenceNumber;const p=[...args,...Array(6-args.length).fill(0)];const line=encodeLine(['RV2','K',this.boot,sequence,deadline,op,...p]);if(line.trim().length>128)throw Error('Frame too large');const reply=await this.wait('setup',line,sequence);if(!reply.accepted){const error=Error(`${op} rejected; outputs/qualification are not assumed`+(op==='WINDOWS'?'; review both captures and direction, then choose a slower qualified HOME speed if braking distance exceeds the measured half-window; never enlarge a window to pass':''));error.reply=reply;throw error;}return reply;};const result=this.chain.then(run);this.chain=result.catch(()=>{});return result;}
 async firstFault(){
  const reply=await this.request('READ',[9]);
  if(reply.page!==9)throw Error('First fault page requires fw03');
  return reply;
 }
 raw(){return this.request('READ',[3]);}
 async waitState(predicate,{timeout=30000,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){const until=this.now()+timeout;while(this.now()<=until){await this.request('KEEP');await this.request('READ',[0]);const t=this.lastTelemetry;if(t&&this.now()-t.received_at<=350){if(t.faults.length)throw Error('Latched fault: '+t.faults.join(','));if(predicate(t))return t;}await wait(100);}throw Error('Guided stage timed out; no retry or timeout widening');}
 async sequence({wait}={}){const config=await this.request('READ',[1]);const speed=config.fields.home_speed_mdeg_s;if(!Number.isInteger(speed)||speed<=0)throw Error('Qualified HOME speed required');const homeTimeout=Math.ceil(360000000/speed)+3000;const trace=[];const go=async(action,arg,target,label)=>{await this.request('MOVE',[action,arg]);const t=await this.waitState(t=>t.state==='READY'&&t.reference_valid&&Math.abs(((t.yaw_deg-target+540)%360)-180)<=1,{wait,timeout:action===1?homeTimeout:30000});trace.push({label,controller:t});};
 await go(1,0,0,'fixed-direction HOME');await go(2,90000,90,'positive pan');await go(3,0,0,'centre');await go(2,270000,270,'negative shortest pan');await go(3,0,0,'centre');await this.request('MOVE',[5,0]);const state=await this.request('READ',[0]);if(state.fields.sequence_stage!==10)throw Error('Observed controller sequence incomplete');return trace;
 }
}
