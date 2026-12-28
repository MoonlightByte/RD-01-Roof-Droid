// Elapsed time measures what the tablet observed, never an inferred power-on.
export function checks(r,rtt,frameAge){
  const c=r?.status?.controller,link=!!r&&Number.isFinite(rtt)&&rtt>=0&&rtt<=1000;
  const fault=!!(c?.faults?.length||r?.motor?.overtemp||r?.motor?.communication_fault);
  const pico=link&&Number.isFinite(c?.age_ms)&&c.age_ms>=0&&c.age_ms+rtt<=350&&
    // A reporting Pico is lit even while it reports a fault in another part.
    (fault||c.sensors_valid===true&&c.hall_ready===true);
  const camera=link&&r.status.camera.status==='observing'&&r.camera?.frame_age_ms>=0&&
    Number.isFinite(r.camera?.frame_age_ms)&&r.camera.frame_age_ms+rtt<750;
  const video=link&&Number.isFinite(frameAge)&&frameAge>=0&&frameAge<1200;
  const flags=[true,link,pico,camera,video],count=flags.filter(Boolean).length;
  return {flags,count,fault,stage:fault?(c?.faults?.some(f=>f!=='driver')?'Controller fault':'Motor driver fault'):!link?'Waiting for RD01 Wi-Fi and station':
    !pico?'Checking Pico and sensors':!camera?'Checking camera':!video?'Waiting for first video frame':'Live systems online'};
}

export function bootPanel(native){
  const $=id=>document.getElementById(id);
  const strip=$('power-strip'),online=$('power-online'),meter=$('power-meter'),local=$('local-tools'),scan=$('power-scan');
  let lease=false;
  let start=null,wait=false,finished=null,next=0,done=false,last='',boot=null,connected=null;
  const mark=(name,ms)=>native?.commissioning?.('BOOT,'+name+','+Math.round(ms));
  scan.onclick=e=>{if(e.isTrusted)native?.rescanLink?.(true);};
  function paint(r,rtt,videoAge){
    const t=performance.now(),elapsed=t-start;
    const {flags,count,stage:status,fault}=checks(r,rtt,videoAge);
    const stage=wait&&lease?'Wi-Fi connected · Waiting for RD01':status;
    if(!wait&&count===5&&!fault){
      if(finished===null){finished=t;mark('online',elapsed);}
      if(t-finished>3800){online.hidden=true;done=true;return;}
    }else finished=null;
    if(wait&&lease)scan.hidden=true;
    if(wait&&!lease&&t>=next){
      const allowed=native?.scanAllowed?.();
      scan.hidden=typeof allowed!=='boolean'||allowed;
      if(allowed)native.rescanLink(false);
      // Allow for Pi firmware before the measured 28 s Linux startup.
      // Try early for a warm Pi and again near 35 and 57 s on a cold start.
      // Native code enforces a rolling budget even across outages.
      next=t+(elapsed<12000?32000:elapsed<50000?22000:42000);
    }
    const time=Math.floor(((finished??t)-start)/1000);
    const note=wait&&lease?'Checking the station. Camera and head status will follow.':
      wait?'Reconnecting automatically. Check the saved RD01 network if the wait continues.':
      fault?'Tap the warning bar below to see where.':
      count===5?(r.companion?.active?'Motion supervised':'Camera ready · check motion status below'):
      'Readings must be fresh. Vehicle pairing is optional.';
    const key=[...flags,stage,time,note].join('-');
    if(key===last)return;
    last=key;
    $('power-stage').textContent=stage;
    $('power-note').textContent=note;
    $('power-time').textContent=count+'/5  ·  '+time+' s';
    meter.setAttribute('aria-valuenow',count);
    [...meter.children].forEach((n,i)=>n.classList.toggle('ok',flags[i]));
    strip.classList.toggle('fault',fault);
  }
  function offline(){
    if(wait)return;
    start=performance.now();connected=finished=null;last='';wait=true;done=false;next=start+2500;
    online.hidden=true;local.insertBefore(strip,scan);paint(null,0,Infinity);
  }
  setInterval(()=>{if(wait&&!document.hidden)paint(null,0,Infinity);},1000);
  function update(r,rtt,age){
    const id=r.status.controller?.boot;
    if(boot&&id&&boot!==id&&!wait)offline();
    if(id)boot=id;
    if(done)return;
    if(wait||connected===null){
      wait=false;connected=performance.now();start??=connected;mark('station',connected-start);
      online.append(strip);online.hidden=false;
    }
    // Keep the camera unobstructed beyond the initial diagnostic report.
    if(r.companion?.active||performance.now()-connected>25000){
      online.hidden=true;done=true;return;
    }
    paint(r,rtt,age);
  }
  function localLink(available){
    if(lease===available)return;
    lease=available;
    if(!wait)return;
    if(lease)mark('wifi',performance.now()-start);
    else next=performance.now()+2500;
    paint(null,0,Infinity);
  }
  return {offline,update,localLink};
}
