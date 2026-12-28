// Camera results pushed to the tablet as they arrive, on one long-lived authenticated GET.
// The tablet no longer has to ask: a box reaches the screen one camera result after it is
// confirmed, not at the next quarter-second report. Observations only; never motion authority.
//
// Record, big-endian:
//   u16 size of what follows     u8 version = 1     u8 flags (bit 0: camera observing)
//   u32 camera sequence          u32 published, Pi monotonic ms          u32 sent, same clock
//   u8 count, then per box:      u16 x, y, w, h as fractions of the frame times 65535
//                                u8 confidence times 255      u8 name length, name in ASCII
// The boxes are the ones the page draws: observations() over the classes the store has
// confirmed. A record is repeated every 400 ms when nothing arrives, so the tablet can tell a
// quiet camera from a lost link.
import {filterScene} from '../public/scene.mjs';
import {observations} from '../public/copilot.mjs';

export const VERSION=1,OBSERVING=1,MAX_BOXES=20,MAX_NAME=24,KEEP_ALIVE_MS=400,BEHIND=16384;
const part=v=>Math.max(0,Math.min(65535,Math.round(v*65535)));

export function encode({sequence=0,published=0,sent=0,observing=false,boxes=[]}){
  const list=observing?boxes.slice(0,MAX_BOXES):[];
  const names=list.map(b=>Buffer.from(String(b.name).replace(/[^\x20-\x7e]/g,'?').slice(0,MAX_NAME),'latin1'));
  const out=Buffer.alloc(17+names.reduce((sum,n)=>sum+10+n.length,0));
  out.writeUInt16BE(out.length-2,0);out[2]=VERSION;out[3]=observing?OBSERVING:0;
  out.writeUInt32BE(sequence>>>0,4);out.writeUInt32BE(published>>>0,8);out.writeUInt32BE(sent>>>0,12);
  out[16]=list.length;
  let at=17;
  list.forEach((b,i)=>{
    for(const v of [b.box.x,b.box.y,b.box.w,b.box.h]){out.writeUInt16BE(part(v),at);at+=2;}
    out[at++]=Math.max(0,Math.min(255,Math.round(b.confidence*255)));
    out[at++]=names[i].length;names[i].copy(out,at);at+=names[i].length;
  });
  return out;
}

export class VisionFeed {
  constructor({store,clock,scene}){Object.assign(this,{store,clock,scene});this.filters=new WeakMap();this.clients=new Set();this.sentAt=-Infinity;this.skipped=0;}
  record(mode='bridge'){
    const now=this.clock(),status=this.store.snapshot(),camera=this.store.camera;
    const observing=status.camera.status==='observing';
    const expanded=mode!=='bridge'&&this.scene;
    const counts=expanded?{...status.camera.counts,...this.scene.update(camera,now)}:status.camera.counts;
    const boxes=observing?observations(camera,status.controller,now,counts):[];
    return encode({sequence:camera?.sequence,published:camera?.published_mono_ms,sent:now,observing,
      boxes:expanded?filterScene(boxes,mode):boxes});
  }
  /** Call when the store has accepted a camera result. */
  publish(){
    if(!this.clients.size)return;
    const records=new Map();this.sentAt=this.clock();
    // Each record replaces the last. A client that is behind gets the next one, not a queue.
    for(const res of this.clients){if(res.writableLength>BEHIND){this.skipped++;continue;}
      const mode=this.filters.get(res)??'bridge';
      if(!records.has(mode))records.set(mode,this.record(mode));
      res.write(records.get(mode));}
  }
  tick(){if(this.clock()-this.sentAt>=KEEP_ALIVE_MS)this.publish();}
  serve(res,filter){
    const mode=this.scene&&['road','all'].includes(filter)?filter:'bridge';
    this.filters.set(res,mode);
    res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-RD01-Vision':'boxes-stream-v1','X-RD01-Scene':mode});
    res.flushHeaders();res.socket?.setNoDelay(true);
    if(!this.clients.size)this.sentAt=this.clock();
    this.clients.add(res);
    res.once('close',()=>this.clients.delete(res));res.on('error',()=>res.destroy());
    res.write(this.record(mode));
  }
}
