// Optional read-only GPSD client. Receiver time and the Zero wall clock may
// differ. Require advancing receiver epochs and expire with monotonic time.
import {createConnection} from 'node:net';
export function positionFeed(clock){
 let last=null,fix=null,at=0;
 function reset(){last=fix=null}
 function ingest(r){
   if(r?.class!=='TPV')return;
   const epoch=typeof r.time==='string'?Date.parse(r.time):NaN;
   const uncertainty=Number.isFinite(r.eph)?r.eph:
    [r.epx,r.epy].every(n=>Number.isFinite(n)&&n>=0)?Math.hypot(r.epx,r.epy):NaN;
   if(![2,3].includes(r.mode)||![epoch,r.lat,r.lon,uncertainty].every(Number.isFinite)||
      Math.abs(r.lat)>90||Math.abs(r.lon)>180||uncertainty<=0||uncertainty>40){reset();return}
   const now=clock();
   if(last&&last.epoch===epoch)return;
   const valid=last&&last.device===r.device&&epoch>last.epoch&&epoch-last.epoch<=8000&&
     now-last.received<=8000&&Math.abs((now-last.received)-(epoch-last.epoch))<=2000;
   last={epoch,device:r.device,received:now};
   at=now;fix=valid?{x:Math.round((r.lon+117.54)*100000),y:Math.round((34.045-r.lat)*100000),
     precision:Math.ceil(uncertainty),stamp:epoch}:null;
 }
 function read(){
   const age=Math.ceil(clock()-at);
   return fix&&age>=0&&age<=8000?{...fix,age}:null;
 }
 return {ingest,read,reset};
}
export function startReceiver(clock,connect=createConnection){
 const feed=positionFeed(clock);
 let retry,socket,closed=false;
 function start(){
    let pending='';
    const s=socket=connect({host:'127.0.0.1',port:2947});
    s.setEncoding('utf8');s.setTimeout(15000,()=>s.destroy());
    s.on('connect',()=>s.write('?WATCH={"enable":true,"json":true};\n'));
    s.on('data',chunk=>{
       pending+=chunk;
       if(pending.length>131072){s.destroy();return}
       const lines=pending.split('\n');pending=lines.pop();
       for(const line of lines){
          try{feed.ingest(JSON.parse(line))}catch{feed.reset()}
       }
    });
    s.on('error',()=>s.destroy());
    s.on('close',()=>{feed.reset();if(!closed)retry=setTimeout(start,5000)});
 }
 start();
 return {read:feed.read,close(){closed=true;clearTimeout(retry);socket.destroy();feed.reset()}};
}
