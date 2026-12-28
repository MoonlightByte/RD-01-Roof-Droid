// Length-prefixed JPEGs. Publish only verified atomic camera snapshots, and
// skip frames when a client is behind instead of building a queue on the Pi.
import {watch} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readSnapshot} from '../../V2-firmware-01/candidate/host/src/snapshots.mjs';

export function streamCamera(res,directory,rate=()=>20,onTiming=null){
  let reading=false,pending=false,last=-1,watcher,next=0,sampleAt=0;
  async function update(){
    if(res.destroyed||res.writableEnded||res.writableNeedDrain)return;
    const now=Number(process.hrtime.bigint()/1000000n);
    if(now+3<next)return;
    if(reading){pending=true;return;}
    reading=true;
    try{
      const {sequence,data}=await readSnapshot({directory});
      if(sequence===last||res.destroyed||res.writableEnded)return;
      const header=Buffer.alloc(12);
      header.writeUInt32BE(data.length,0);
      header.writeUInt32BE(sequence>>>0,4);
      const sent=Number(process.hrtime.bigint()/1000000n);
      header.writeUInt32BE(sent>>>0,8);
      res.write(Buffer.concat([header,data]));
      last=sequence;
      // The sealed reader exposes only sequence and JPEG. Sample the matching
      // publication after sending so no timing measurement delays a picture.
      if(onTiming&&sent>=sampleAt){
        sampleAt=sent+1000;
        readFile(join(directory,'snapshot.json'),'utf8').then(text=>{
          const meta=JSON.parse(text),published=meta.published_mono_ms;
          if(meta.sequence===sequence&&Number.isSafeInteger(published)&&published<=sent&&sent-published<=1500)
            onTiming({sequence,published,sent});
        }).catch(()=>{});
      }
      const limit=rate(),interval=1000/limit;
      // Carry fractional deadlines so 15/20 does not round down to 10/20.
      next=limit>=20?0:(next&&now-next<interval?next:now)+interval;
    }catch{/* A camera restart or rename race is retried on the next publication. */}
    finally{
      reading=false;
      if(pending){pending=false;void update();}
    }
  }
  try{
    watcher=watch(directory,(_event,file)=>{if(file==='snapshot.json')void update();});
  }catch{res.writeHead(503);res.end();return;}
  const retry=setInterval(update,500);
  watcher.on('error',()=>res.end());
  res.once('close',()=>{watcher.close();clearInterval(retry);});
  res.on('error',()=>res.destroy());
  res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.flushHeaders();
  void update();
}
