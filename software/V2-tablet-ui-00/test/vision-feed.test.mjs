import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {makeMonitor} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';
import {encode,VisionFeed,VERSION,MAX_BOXES,KEEP_ALIVE_MS} from '../host/vision-feed.mjs';

// The reader the tablet uses, in JavaScript: the same checks as BridgeBoxes.java.
export function decode(buffer){
  const records=[];let at=0;
  while(buffer.length-at>=2){
    const size=buffer.readUInt16BE(at);if(size<15||size>1024)throw Error('record size');
    if(buffer.length-at-2<size)break;
    const r=buffer.subarray(at+2,at+2+size);at+=2+size;
    if(r[0]!==VERSION)throw Error('version');
    const out={observing:Boolean(r[1]&1),sequence:r.readUInt32BE(2),published:r.readUInt32BE(6),sent:r.readUInt32BE(10),boxes:[]};
    let p=15;
    for(let i=0;i<r[14];i++){
      if(p+10>r.length)throw Error('box');
      const [x,y,w,h]=[0,2,4,6].map(o=>r.readUInt16BE(p+o)/65535),length=r[p+9];
      if(p+10+length>r.length)throw Error('name');
      out.boxes.push({x,y,w,h,confidence:r[p+8]/255,name:r.toString('latin1',p+10,p+10+length)});p+=10+length;
    }
    if(p!==r.length)throw Error('trailing bytes');
    records.push(out);
  }
  return {records,rest:buffer.subarray(at)};
}
const packet=(sequence,now,detections)=>Buffer.from(JSON.stringify({schema:1,source:'test-1',sequence,published_mono_ms:now,
  width:1280,height:720,inference_valid:true,detections}));
const person=(x=320)=>({name:'person',confidence:.9,x,y:144,w:256,h:432});

test('a record round-trips, is bounded, and says nothing when the camera is not observing',()=>{
  const boxes=[{name:'person',confidence:.9,box:{x:.25,y:.2,w:.2,h:.6}},{name:'possible cyclist',confidence:.66,box:{x:0,y:0,w:1,h:1}}];
  const {records,rest}=decode(encode({sequence:7,published:123456,sent:123460,observing:true,boxes}));
  assert.equal(rest.length,0);assert.equal(records.length,1);
  const r=records[0];
  assert.deepEqual([r.observing,r.sequence,r.published,r.sent],[true,7,123456,123460]);
  assert.deepEqual(r.boxes.map(b=>b.name),['person','possible cyclist']);
  assert.ok(Math.abs(r.boxes[0].x-.25)<1e-4&&Math.abs(r.boxes[0].h-.6)<1e-4&&Math.abs(r.boxes[0].confidence-.9)<.003);
  assert.deepEqual(r.boxes[1],{x:0,y:0,w:1,h:1,confidence:Math.round(.66*255)/255,name:'possible cyclist'});
  assert.equal(decode(encode({sequence:8,published:1,sent:2,observing:false,boxes})).records[0].boxes.length,0);
  const many=Array.from({length:40},()=>({name:'a very long name that goes on \u00e9 and on',confidence:2,box:{x:-1,y:2,w:.5,h:.5}}));
  const big=encode({sequence:1,published:1,sent:1,observing:true,boxes:many}),full=decode(big).records[0];
  assert.ok(big.length<=17+MAX_BOXES*34);assert.equal(full.boxes.length,MAX_BOXES);
  assert.deepEqual([full.boxes[0].x,full.boxes[0].y,full.boxes[0].confidence,full.boxes[0].name.length],[0,1,1,24]);
  assert.ok(/^[\x20-\x7e]*$/.test(full.boxes[0].name));
  // Two records in one read, and a record cut in the middle.
  const two=Buffer.concat([encode({sequence:1,observing:true,boxes}),encode({sequence:2,observing:true,boxes:[]})]);
  assert.deepEqual(decode(two).records.map(x=>x.sequence),[1,2]);
  const cut=decode(two.subarray(0,two.length-3));
  assert.equal(cut.records.length,1);assert.equal(cut.rest.length,two.length-3-encode({sequence:1,observing:true,boxes}).length);
});

test('the feed pushes a confirmed box as soon as the store accepts the result',()=>{
  let now=10000;
  const store=new ObservationStore(()=>now),feed=new VisionFeed({store,clock:()=>now}),sent=[];
  feed.clients.add({writableLength:0,write:b=>sent.push(b)});
  const give=(sequence,detections)=>{if(store.ingestCamera(packet(sequence,now,detections)))feed.publish();};
  give(1,[person()]);now+=50;give(2,[person()]);            // a new source needs two results before it is used
  assert.equal(sent.length,1);
  assert.equal(decode(sent[0]).records[0].boxes.length,0,'one sighting is not yet a confirmed box');
  now+=50;give(3,[person(330)]);now+=50;give(4,[person(340)]);
  const last=decode(sent.at(-1)).records[0];
  assert.equal(sent.length,3);
  assert.deepEqual([last.observing,last.sequence,last.published,last.sent,last.boxes.length],[true,4,now,now,1]);
  assert.equal(last.boxes[0].name,'person');assert.ok(Math.abs(last.boxes[0].x-340/1280)<1e-4);
  // Nothing new: silent until the keep-alive is due, and the keep-alive carries the truth of the moment.
  now+=KEEP_ALIVE_MS-1;feed.tick();assert.equal(sent.length,3);
  now+=1;feed.tick();assert.equal(sent.length,4);assert.equal(decode(sent[3]).records[0].boxes.length,1);
  now+=1500;feed.tick();
  assert.deepEqual([decode(sent[4]).records[0].observing,decode(sent[4]).records[0].boxes.length],[false,0],'a stale camera clears the boxes');
  // A client that is behind is skipped, not queued for.
  feed.clients.clear();const slow=[];feed.clients.add({writableLength:20000,write:b=>slow.push(b)});
  now+=KEEP_ALIVE_MS;feed.tick();assert.equal(slow.length,0);assert.equal(feed.skipped,1);
});

test('the monitor serves the feed to the paired tablet only',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'rd01-vision-'));
  const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
  const token=randomBytes(24).toString('hex');
  const server=makeMonitor({station,store,directory,token});
  t.after(async()=>{server.close();server.closeAllConnections();await rm(directory,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(origin+'/api/vision')).status,401);
  assert.equal((await fetch(origin+'/api/vision',{method:'POST',headers:{Authorization:'Bearer '+token}})).status,405);
  let data=Buffer.alloc(0);const arrivals=[];
  const request=http.get(origin+'/api/vision',{headers:{Authorization:'Bearer '+token}});
  const [response]=await once(request,'response');
  assert.equal(response.statusCode,200);assert.equal(response.headers['x-rd01-vision'],'boxes-stream-v1');
  response.on('data',chunk=>{data=Buffer.concat([data,chunk]);arrivals.push(monotonicMs());});
  t.after(()=>request.destroy());
  await delay(60);
  assert.equal(decode(data).records.length,1,'the present state at once');
  assert.equal(decode(data).records[0].observing,false);
  // Camera results as the camera program sends them: through the store the monitor was given.
  let sequence=0;const gave=[];
  for(let i=0;i<8;i++){gave.push(monotonicMs());store.ingestCamera(packet(++sequence,monotonicMs(),[person(300+i*10)]));await delay(50);}
  await delay(60);
  const records=decode(data).records,seen=records.filter(r=>r.boxes.length);
  assert.ok(seen.length>=5,'boxes for the confirmed results: '+seen.length);
  assert.ok(Math.abs(seen.at(-1).boxes[0].x-370/1280)<1e-4);
  for(const r of seen)assert.ok(r.sent-r.published>=0&&r.sent-r.published<40,'pushed within the same moment: '+(r.sent-r.published)+' ms');
  // Quiet camera: keep-alives, then "not observing" once the last result is too old.
  await delay(1700);
  const after=decode(data).records;
  assert.ok(after.length>=records.length+3);
  assert.equal(after.at(-1).observing,false);assert.equal(after.at(-1).boxes.length,0);
});
