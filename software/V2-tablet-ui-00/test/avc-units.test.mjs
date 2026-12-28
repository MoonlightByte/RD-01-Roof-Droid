// Framed H.264 for the native tablet viewer: the station relay, and the whole path
// supervisor -> local socket -> relay -> paired HTTP. Stand-in encoder; no camera.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {serveUnits,BEHIND} from '../host/avc.mjs';
import {makeMonitor} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {Packets,packet,HEADER} from '../../V2-simulator-00/pi/access-units.mjs';

// The supervisor listens on a Unix socket, as on the Pi.
const unix={skip:process.platform==='win32'&&'Unix sockets: run on Linux or WSL'};
const stream=readFileSync(new URL('../../V2-simulator-00/test/fixtures/avc-320x180.h264',import.meta.url));
const truth=JSON.parse(readFileSync(new URL('../../V2-simulator-00/test/fixtures/avc-320x180.json',import.meta.url))).units;
const units=[];
{let at=0;for(const u of truth){units.push(stream.subarray(at,at+u.size));at+=u.size;}}
async function until(check,ms=4000){
  for(const end=Date.now()+ms;Date.now()<end;await delay(10))if(check())return;
  assert.fail('timed out waiting');
}
// What serveUnits needs of an HTTP response, with the back-pressure under the test's control.
function response(){
  const res=new EventEmitter();
  Object.assign(res,{wrote:[],status:0,writableLength:0,destroyed:false,headersSent:false,ended:false,noDelay:false,
    socket:{setNoDelay(v){res.noDelay=v;}},
    writeHead(status,headers){res.status=status;res.headers=headers;res.headersSent=true;},
    write(b){res.wrote.push(Buffer.from(b));return true;},
    end(){res.ended=true;}});
  return res;
}
const parse=buffers=>{const out=[];new Packets(p=>out.push(p)).push(Buffer.concat(buffers));return out;};

test('relay: keep-alives until the first picture, whole pictures after, a slow tablet resumes at a key picture',unix,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-units-'));
  let peer,asked='';
  const upstream=createServer(socket=>{peer=socket;socket.on('error',()=>{});socket.once('data',b=>{asked=b.toString();});});
  t.after(()=>{upstream.close();peer?.destroy();rmSync(dir,{recursive:true,force:true});});
  upstream.listen(join(dir,'avc.sock'));await once(upstream,'listening');
  let now=1000;
  const res=response(),stats=serveUnits(res,dir,4,()=>true,()=>now);
  await until(()=>asked&&res.headersSent);
  assert.equal(asked,'au 4');
  assert.equal(res.status,200);assert.equal(res.headers['X-RD01-Video'],'avc-units-v1');assert.equal(res.noDelay,true);
  now=1400;await until(()=>res.wrote.length>=2,1500);
  assert.deepEqual(parse(res.wrote).map(p=>[p.size,p.sent]).slice(0,2),[[0,1000],[0,1400]]);
  res.wrote.length=0;
  const send=(i,sent)=>peer.write(packet(units[i],{sequence:i,key:truth[i].key},sent));
  send(0,2000);send(1,2050);send(2,2100);
  await until(()=>res.wrote.length===3);
  res.writableLength=BEHIND;                        // one picture short of the limit: still sent
  send(3,2150);await until(()=>res.wrote.length===4);
  res.writableLength=BEHIND+1;                      // the tablet has stopped reading
  for(let i=4;i<=21;i++)send(i,2000+50*i);          // includes key picture 20, which cannot be sent either
  await until(()=>stats.dropped===18);
  res.writableLength=0;
  for(let i=22;i<=41;i++)send(i,2000+50*i);
  await until(()=>stats.sent===6);
  const got=parse(res.wrote);
  assert.deepEqual(got.map(p=>p.sequence),[0,1,2,3,40,41]);
  assert.deepEqual(got.map(p=>[p.key,p.gap]),[[true,false],[false,false],[false,false],[false,false],[true,true],[false,false]]);
  got.forEach(p=>assert.ok(p.bytes.subarray(HEADER).equals(units[p.sequence])));
  assert.deepEqual(stats,{sent:6,dropped:36});
  await delay(450);
  assert.equal(parse(res.wrote).length,6,'no keep-alive once pictures have started');
  // Several pictures in one read from the supervisor all go out: none is dropped for arriving together.
  res.wrote.length=0;
  peer.write(Buffer.concat([42,43,44,45].map(i=>packet(units[i],{sequence:i,key:truth[i].key},4100+50*i))));
  await until(()=>res.wrote.length===4);
  assert.deepEqual(parse(res.wrote).map(p=>p.sequence),[42,43,44,45]);
  res.emit('close');await until(()=>peer.destroyed);
});

test('relay: ends the session when the station is no longer parked, and answers 503 with no supervisor',unix,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-units-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const none=response();serveUnits(none,dir,4,()=>true);
  await until(()=>none.ended);
  assert.equal(none.status,503);
  let allowed=true;const peers=[];
  const upstream=createServer(socket=>{peers.push(socket);socket.on('error',()=>{});socket.resume();});
  t.after(()=>{upstream.close();peers.forEach(p=>p.destroy());});
  upstream.listen(join(dir,'avc.sock'));await once(upstream,'listening');
  const res=response();serveUnits(res,dir,2,()=>allowed);
  await until(()=>peers.length===1&&res.headersSent);
  allowed=false;
  await until(()=>res.ended&&peers[0].destroyed,1500);
  // Damaged framing from the supervisor ends the session instead of reaching the tablet.
  const bad=response();serveUnits(bad,dir,2,()=>true);
  await until(()=>peers.length===2&&bad.headersSent);
  const before=bad.wrote.length;
  peers[1].write(Buffer.alloc(HEADER,0xff));
  await until(()=>bad.ended);
  assert.equal(bad.wrote.length,before);
});

test('supervisor to tablet: paired, parked, every picture intact and in order, and the JPEG worker returns',unix,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-units-'));
  const fixture=spawn(process.execPath,[fileURLToPath(new URL('avc-units-fixture.mjs',import.meta.url)),dir],
    {stdio:['ignore','inherit','inherit'],env:{...process.env,RD01_FIXTURE_LINGER:'300'}});
  const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
  process.env.RD01_AVC_TRIAL='1';
  const token='fixture-only-0123456789-abcdef-987654321';
  const server=makeMonitor({station,store,directory:dir,token});
  t.after(()=>{fixture.kill('SIGTERM');server.close();server.closeAllConnections();rmSync(dir,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const starts=()=>existsSync(join(dir,'jpeg-starts'))?readFileSync(join(dir,'jpeg-starts')).length:0;
  await until(()=>existsSync(join(dir,'avc.sock'))&&starts()===1);
  const get=(extra={},auth=true)=>fetch(url+'/api/video/units',{headers:{...(auth?{Authorization:'Bearer '+token}:{}),'X-RD01-Trial':'4',...extra}});
  assert.equal((await get({},false)).status,401);
  assert.equal((await get()).status,403,'not parked');
  station.setMode('parked');
  assert.equal((await get({'X-RD01-Trial':'5'})).status,403);
  assert.equal((await (await fetch(url+'/api/info')).json()).avc_units,true);
  assert.equal(starts(),1,'refused requests leave the camera with the JPEG worker');

  const began=monotonicMs(),res=await get();
  assert.equal(res.status,200);assert.equal(res.headers.get('x-rd01-video'),'avc-units-v1');
  const got=[];let alive=0;
  const packets=new Packets(p=>{if(p.size)got.push({...p,at:monotonicMs()});else alive++;});
  for await(const chunk of res.body)packets.push(Buffer.from(chunk));     // the stand-in encoder ends after 60 pictures
  assert.ok(alive>=1,'a keep-alive arrives before the encoder has started');
  assert.equal(got.length,60);
  got.forEach((p,i)=>{
    assert.equal(p.sequence,i);assert.equal(p.key,truth[i].key);assert.equal(p.gap,false);
    assert.ok(p.bytes.subarray(HEADER).equals(units[i]),'picture '+i);
    assert.ok(p.sent>=began&&p.sent<=p.at+1,'sent time on the station clock');
    if(i)assert.ok(p.sent>=got[i-1].sent);
  });
  // One picture per 20 ms from the encoder: each leaves on the pipe's silence, not on the next picture.
  const spacing=got.slice(1).map((p,i)=>p.sent-got[i].sent).sort((a,b)=>a-b);
  assert.ok(spacing[Math.floor(spacing.length/2)]>=15&&spacing[Math.floor(spacing.length/2)]<=30,'median spacing '+spacing[30]);
  const seen=JSON.parse(readFileSync(join(dir,'encoder-args')));
  assert.equal(seen.library,'/opt/rd01/camera/lib');
  assert.equal(seen.args[seen.args.indexOf('--bitrate')+1],'4000000');
  assert.ok(seen.args.includes('--post-process-file'),'the detection stage stays in the encoder session');
  await until(()=>starts()===2);                                           // the JPEG worker has the camera again

  // A tablet that leaves mid-stream also hands the camera back.
  const control=new AbortController(),again=await fetch(url+'/api/video/units',{signal:control.signal,headers:{Authorization:'Bearer '+token,'X-RD01-Trial':'2'}});
  const reader=again.body.getReader();let bytes=0;
  while(bytes<20000)bytes+=(await reader.read()).value.length;
  control.abort();
  await until(()=>starts()===3);
});

test('continuous camera keeps the paired 4 Mbps Bridge stream across mode changes and a simulated pan',unix,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-live-'));
  const old={...process.env};
  process.env.RD01_AVC_TRIAL='1';
  process.env.RD01_AVC_ENCODER='stand-in';
  const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
  const token='test-continuous-1234567890abcdef0123456789';
  const server=makeMonitor({station,store,directory:dir,token});
  const sockets=[];
  const fake=createServer(socket=>{sockets.push(socket);socket.on('error',()=>{});});
  t.after(()=>{
    for(const key of ['RD01_AVC_TRIAL','RD01_AVC_ENCODER']){
      if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
    }
    for(const socket of sockets)socket.destroy();
    server.closeAllConnections();server.close();fake.close();rmSync(dir,{recursive:true,force:true});
  });
  fake.listen(join(dir,'avc-live.sock'));await once(fake,'listening');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const get=(path='units',rate='4',auth=true)=>fetch(url+'/api/video/'+path,{headers:{
    ...(auth?{Authorization:'Bearer '+token}:{}),'X-RD01-Trial':rate}});
  const info=await (await fetch(url+'/api/info')).json();
  assert.ok(info.avc_units&&info.avc_continuous&&!info.avc_trial);
  assert.equal(info.video,'avc-units-v1');
  for(const path of ['/api/snapshot','/api/video']){
    const old=await fetch(url+path,{headers:{Authorization:'Bearer '+token}});
    assert.equal(old.status,410);
  }
  assert.equal((await get('units','4',false)).status,401);
  assert.equal((await get('avc')).status,403);
  assert.equal((await get('units','6')).status,403);
  assert.equal(station.mode.value,'under_way');
  const res=await get();assert.equal(res.status,200);
  const got=[],packets=new Packets(p=>{if(p.size)got.push(p.sequence);});
  const read=(async()=>{for await(const part of res.body)packets.push(Buffer.from(part));})();
  sockets[0].write(packet(units[0],{sequence:0,key:true},monotonicMs()));
  await until(()=>got.length===1);
  station.setMode('parked');await delay(320);
  station.setMode('under_way');
  station.car={snapshot:()=>({gear:'D',speed_kph:50})};
  store.snapshot=()=>({controller:{state:'PANNING'}});
  await delay(320);
  sockets[0].write(packet(units[1],{sequence:1},monotonicMs()));
  await until(()=>got.length===2);
  assert.deepEqual(got,[0,1]);assert.equal(sockets.length,1);
  station.liveBench=()=>true;
  await read;
  assert.equal((await get()).status,403);
});

test('opt-in pacing preserves the exact stream including paired bursts and close',async()=>{
  const {pictureWriter}=await import('../host/avc.mjs');
  const res=response(),w=pictureWriter(res,true);
  const a=Buffer.alloc(25101,23),b=Buffer.alloc(12401,42),c=Buffer.from('small');
  w.send(a);assert.ok(res.wrote[0].length<a.length);
  w.send(b);await until(()=>res.wrote.length===5);
  w.send(c);assert.deepEqual(Buffer.concat(res.wrote),Buffer.concat([a,b,c]));
  w.send(a);w.cancel();const length=res.wrote.length;await delay(20);
  assert.equal(res.wrote.length,length);
  pictureWriter(res,false).send(b);assert.deepEqual(res.wrote.at(-1),b);
});
