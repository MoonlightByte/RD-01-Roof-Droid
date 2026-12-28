// One UART owner for normal RV2 control and read-only status pages. Uses the
// same sequence counter because telemetry reports max(control,setup).
import {ControllerClock} from '../../V2-firmware-01/candidate/host/src/controller-clock.mjs';
import {LineDecoder,parseTelemetry,decodeLine,encodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
import {OperatorControl} from './operator-control.mjs';

const crc=s=>{let c=65535;for(const b of Buffer.from(s)){c^=b<<8;for(let n=0;n<8;n++)c=(c<<1^(c&32768?0x1021:0))&65535;}return c;};
// Motion 09 update frame, no data. The controller checks the boot id.
export const restartFrame=boot=>{
  const head='U9|Z|'+boot+'|00000000|00000000|00000000|';
  return head+'|'+crc(head).toString(16).padStart(4,'0')+'\n';
};

// An estimate selects an initial direction only. Never seed the Pico position,
// issue a YAW or infer a reference from the tablet or a saved counter.
export function coldHomeHint(c,p,firmware,recovery){
  if(firmware!==7||recovery?.phase!=='idle'||recovery.count!==0||
     c?.state!=='UNHOMED'||c.reference_valid!==false||!c.sensors_valid||!c.hall_ready||
     c.hall_active!==false||c.faults?.length!==0||c.reference_warning||
     !p?.fresh||p.storage_error!==false||p.basis!=='vehicle'||p.source!=='steps'||
     p.anchor!=='reference'||p.step_count!==0||p.hall_passes!==0)return 0;
  const yaw=p.yaw_deg;
  if(!Number.isFinite(yaw)||yaw<=0||yaw>=360||yaw===180)return 0;
  return yaw>180?1:-1;
}

export function companionPort(station,send){
  const {clock:now,store}=station,proof=new ControllerClock(now),control=new OperatorControl({store,clock:now});
  control.attach(send,proof);
  let request,missed=null,boot,driver,settings,record,revision,profile,probeAt=0,readAt=0,index=0;
  let firmware=null,firstError=null,startup=null,recovery=null;
  let evidence=null,lampPermission=null,amberAt=null,bump=null,bumpAt=0;
  control.homeHint=c=>coldHomeHint(c,station.position?.report(c),firmware,recovery);
  const pages=[0,2,7,3,12,7,3,13,7,3,14,7];
  function diagnostic(line){
    const p=decodeLine(line),r=request,c=store.snapshot().controller;
    if(!r||!c||c.boot!==r.boot||now()-r.at>250||p.length!==14||p[1]!=='S'||p[2]!==r.boot||
       p[3]!==String(r.seq)||p[4]!=='1'||p[5]!==String(r.page)||!p.slice(6).every(x=>/^-?\d+$/.test(x)))return;
    request=null;
    const data=p.slice(6).map(Number);
    if(!data.every(Number.isSafeInteger))return;
    const [a,b,d,e,f,g,h,i]=data;
    if(r.page===0){
      evidence=h;
      record=a===0&&b===1&&d===1&&f===0&&(h===7||h===15)?now():null;
    }else if(r.page===12){
      firmware=a;
      revision=[4,5,6,7,8,9].includes(a)&&b===1&&d===18&&e===12&&f===19360&&g===365000&&h===15&&i===9?now():null;
    }else if(r.page===13){
      firstError=a?{code:a,register:b,bytes:d,echo:!!e,at_ms:f}:null;
      lampPermission=g;
      profile=a===0&&(g===0||g===1)&&h===0&&i===5?now():null;
    }else if(r.page===16){
      amberAt=data.join(',')==='1,250,450,2600,0,0,0,0'?now():null;
    }else if(r.page===17){
      if(a!==1||b<0||b>2||d<0)return;
      bump={at:now(),boot,watching:b===1,settling:b===2,events:d,level_mg:f};bumpAt=now()+1000;
    }else if(r.page===14&&[5,6,7,8,9].includes(firmware)){
      startup={probes:a,configured:b===1,finished_ms:d,wait_code:e,wait_ms:i};
    }else if(r.page===15&&[6,7,8,9].includes(firmware)){
      if(a<0||a>4||b<0||b>10||d<0||d>65535)return;
      recovery={phase:['idle','waiting','checking','restored','locked'][a],
        samples:b,count:d,last_code:e,last_register:f,fault_ms:g,restored_ms:h,bytes:i};
    }else if(r.page===2){
      settings=data.join(',')==='0,110,500,300,8,1,15,9'?now():null;
    }else if(r.page===7){
      driver=null;
      if(a<0||a>0xffffffff||b<0||![d,e,f,h].every(n=>n===0||n===1)||i<0)return;
      driver={boot,at:r.at,live:true,raw:a,warnings:b,ok:!!d&&!f,otpw:!!(a&1),overtemp:!!e||!!(a&2),
        communication_fault:!!f,sg:h&&i<=300&&g>=0&&g<=1023?g:null,
        run_ma:settings==null?null:500,hold_ma:settings==null?null:300};
    }else if(r.page===3||r.page===10){
      const position=r.page===3?{raw:f,total:g,yaw:h===1?i:null}:{raw:a,total:b,centre:d,passes:e,yaw:null};
      station.position?.update({...position,boot,time:r.time},c);
    }
  }
  const reader=new LineDecoder(line=>{
    try{
      if(proof.reply(line)||control.acknowledgement(line))return;
      if(line.startsWith('RV2|S|')){diagnostic(line);return;}
      const c=parseTelemetry(line),at=proof.sampledAt(c);
      if(at===null||!store.ingestController(c,at))return;
      if(boot!==c.boot){
        boot=c.boot;index=0;firmware=firstError=startup=recovery=null;
        profile=revision=record=settings=driver=request=missed=null;
        evidence=lampPermission=amberAt=bump=null;bumpAt=0;
      }
      control.telemetry(c);
    }catch{/* invalid frames supply no motion authority */}
  });
  function tick(){
    const t=now();
    control.tick();
    // Only this private companion issues these one-use YAW IDs. Preserve
    // every pending operation and the public controller's replay semantics.
    if(control.records.size>32){
      for(const [id,op] of control.records){
        if(op!==control.operation&&op.action==='YAW'&&
           ['completed','superseded'].includes(op.status))control.records.delete(id);
        if(control.records.size<=32)break;
      }
    }
    if(t>=probeAt){probeAt=t+450;send(proof.probe()).catch(()=>{});}
    if(t<readAt||request&&t-request.at<=250)return;
    const c=store.snapshot().controller,deadline=proof.commandDeadline(boot);
    if(!c||c.boot!==boot||c.age_ms>350||deadline==null||control.sequence>=2147483645)return;
    // Add the capability read after the last driver sample. Replacing a
    // driver read could put the next one outside its 900 ms freshness bound.
    const pollAmber=firmware===9&&evidence===15&&lampPermission===1;
    let page=pages[index]??16;
    if(++index>=pages.length+(pollAmber?1:0))index=0;
    if(page===14){
      if([6,7,8,9].includes(firmware)&&startup)page=15;
      else if(![5,6,7,8,9].includes(firmware))page=7;
    }
    // Ask again for a page whose reply was lost, in place of one position
    // read. The spacing of the driver reads stays the same.
    if(request&&![3,10,17].includes(request.page))missed=request.page;
    if(page===missed)missed=null;
    else if(page===3&&missed!==null&&!station.position?.commissioning){page=missed;missed=null;}
    // Older controllers never answer page 17, so ask those once a minute.
    // Sentry and rest only: a turning head needs every position read.
    if(page===3&&t>=bumpAt&&!control.lease&&!station.position?.commissioning){page=17;bumpAt=t+(bump?1000:60000);}
    if(page===3&&!c.reference_valid&&station.position?.commissioning)page=10;
    const seq=++control.sequence;
    request={boot,page,seq,time:c.uptime_ms,at:t};readAt=t+150;
    send(encodeLine(['RV2','K',boot,seq,deadline,'READ',page,0,0,0,0,0])).catch(()=>{});
  }
  // LIGHT is the supervised stationary test. AMBER requires independent
  // full lamp qualification and a positive capability reply from this boot.
  function qualified(){
    return ((evidence===7&&lampPermission===0)||(firmware===9&&evidence===15&&lampPermission===1))&&
      [record,settings,revision,profile].every(t=>t!=null&&now()-t<3000)&&
      (![6,7,8,9].includes(firmware)||['idle','restored'].includes(recovery?.phase));
  }
  function amberReady(){
    // The limits on page 16 are fixed for a boot. The Pico still makes its own
    // check of every AMBER frame.
    return qualified()&&evidence===15&&amberAt!=null&&now()-amberAt<10000;
  }
  function output(op,level,token=0){
    const c=store.snapshot().controller,deadline=proof.commandDeadline(boot);
    if(![8,9].includes(firmware)||!c||c.boot!==boot||c.age_ms>350||deadline==null||
       !Number.isInteger(level)||level<0||level>1000||control.sequence>=2147483645||
       (op==='AMBER'&&level>0&&(!amberReady()||level>250)))
      throw Error('Needs Motion 08 or 09 and fresh telemetry');
    const seq=++control.sequence;
    send(encodeLine(['RV2','K',boot,seq,deadline,op,level,token,0,0,0,0])).catch(()=>{});
    return seq;
  }
  return {reader,control,tick,qualified,amberReady,
    light:(level,token)=>output('LIGHT',level,token),
    amber:(level,token)=>output('AMBER',level,token),
    // Lapses after a second. Motion 09 release 7 holds, earlier ones refuse.
    hold:()=>output('HOLD',1),
    // Accepted by release 7 in a hard fault with its outputs off.
    restart:id=>{if(id===boot&&/^[0-9a-f]{8}$/.test(id))send(restartFrame(id)).catch(()=>{});},
    bump:()=>bump&&bump.boot===boot&&now()-bump.at<6000?bump:null,
    driver:()=>driver&&now()-driver.at<900?{...driver,firmware,first_error:firstError,startup,recovery,
      evidence:record==null||now()-record>=3000?null:evidence,amber_ready:amberReady()}:null};
}
