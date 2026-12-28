// Isolated reader under flock. Clock probes and READ requests only.
// Position uses pages 3 and 10. Idle diagnostics use pages 2 and 7.
import {openSync,createReadStream,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {ControllerClock} from '../../V2-firmware-01/candidate/host/src/controller-clock.mjs';
import {monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {LineDecoder,parseTelemetry,decodeLine,encodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';

export function readPhase({send,receive,now=monotonicMs,commissioning=false}){
  const clock=new ControllerClock(now);
  let last,pending,requested=-Infinity,seq=0,page=3,driverAt=-Infinity,driver=null;
  const idle=()=>commissioning&&last.state==='UNHOMED'&&last.sensors_valid&&!last.faults.length;
  function read(n){
    const deadline=clock.commandDeadline(last.boot);
    if(deadline===null||clock.sampledAt(last)===null||![2,3,7,10].includes(n))return;
    seq=Math.max(seq,last.last_command_seq)+1;
    if(seq>=0x7fffffff)return;
    pending={boot:last.boot,seq,time:last.uptime_ms,sent:now(),page:n};
    send(encodeLine(['RV2','K',last.boot,seq,deadline,'READ',n,0,0,0,0,0]));
  }
  return new LineDecoder(line=>{
    try{
      if(line.startsWith('RV2|T|')){
        const c=parseTelemetry(line);
        if(last?.boot!==c.boot){seq=0;driverAt=-Infinity;driver=null;page=commissioning?10:3;pending=null;requested=-Infinity;clock.pending=null;}
        else if(last.sequence>=c.sequence)return;
        last=c;
        const turning=['HOMING','PANNING','CENTERING','REFERENCING','BENCH_SCAN'].includes(c.state);
        if(now()-requested<(turning?90:900))return;
        requested=now();pending=null;send(clock.probe());return;
      }
      if(!last)return;
      if(clock.reply(line)){
        // Page 10 tracks commissioning passes but carries no referenced yaw.
        // Read phase and yaw atomically from page 3 while a real reference
        // exists. Return to Hall tracking on loss without changing legacy mode.
        read(last.reference_valid?3:page);
        return;
      }
      if(!pending||now()-pending.sent>300)return;
      const f=decodeLine(line);
      if(f.length!==14||f[1]!=='S'||f[2]!==pending.boot||f[3]!==String(pending.seq)||
        !f.slice(4).every(s=>/^-?\d+$/.test(s)))return;
      if(f[4]==='0'&&pending.page===10){page=3;pending=null;requested=-Infinity;return;}
      if(f[4]!=='1'||Number(f[5])!==pending.page)return;
      const sample={boot:pending.boot,time:pending.time};
      if(pending.page===2){
        pending=null;driver=null;
        if(!idle())return;
        const [address,sense,run,hold,steps,stealth,irun,ihold]=f.slice(6).map(Number);
        if(address!==0||sense!==110||run!==500||hold!==300||steps!==8||stealth!==1||irun!==15||ihold!==9)return;
        driver={boot:sample.boot,run_ma:run,hold_ma:hold};
        read(7);return;
      }
      if(pending.page===7){
        pending=null;
        const cfg=driver;driver=null;
        if(!idle()||cfg?.boot!==sample.boot)return;
        const [raw,warnings,ok,ot,comm]=f.slice(6).map(Number);
        if(!Number.isSafeInteger(raw)||raw<0||raw>0xffffffff||!Number.isSafeInteger(warnings)||
           warnings<0||![ok,ot,comm].every(x=>x===0||x===1))return;
        // This is the last idle sample. It cannot supply a moving load reading.
        receive({driver:{...cfg,live:false,at_ms:sample.time,raw,ok:!!ok&&!comm,
          warnings,otpw:!!(raw&1),overtemp:!!ot||!!(raw&2),communication_fault:!!comm,sg:null}});
        return;
      }
      if(pending.page===10){
        const [raw,total,centre,passes,position,active,moving,flags]=f.slice(6).map(Number);
        if(![0,1].includes(active)||![0,1].includes(moving)||flags<0||flags>7||
           position< -1||position>=9680)return;
        Object.assign(sample,{raw,total,centre,passes,yaw:null});
      }else{
        Object.assign(sample,{raw:Number(f[10]),total:Number(f[11]),yaw:f[12]==='1'?Number(f[13]):null});
      }
      pending=null;receive(sample);
      if(idle()&&now()-driverAt>=5000){driverAt=now();read(2);}
    }catch{/* Discard partial, corrupt or unrelated serial reports. */}
  });
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const fd=openSync('/dev/serial0','r+');
  const reader=readPhase({commissioning:process.env.RD01_COMMISSION_HOME==='1',send:line=>writeFileSync(fd,line),receive:s=>writeFileSync(3,JSON.stringify(s)+'\n')});
  const serial=createReadStream(null,{fd});
  serial.on('data',chunk=>reader.push(chunk));
  serial.pipe(process.stdout);
}
