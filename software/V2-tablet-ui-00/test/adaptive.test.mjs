import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {makeMonitor} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {decideProfile,LinkStats,latestJPEG,overlaySkew,RunHistory} from '../public/transport.mjs';
import {linkProfile} from '../host/link-profile.mjs';
import {avcArgs} from '../../V2-simulator-00/pi/avc-service.mjs';

const steady={age:55,decode:15,replaced:0,received:40,fps:20,expected:20,restarts:0};
test('capture timing uses the wire clock across rollover, never the unrelated detection sequence',()=>{
  assert.equal(overlaySkew(10,4294967290),16);
  assert.equal(overlaySkew(20,39),-19);
  assert.equal(overlaySkew(undefined,34),null);
});
test('ten hours of accelerated health sampling remains bounded and preserves current polarity',()=>{
  const log=new RunHistory();
  for(let t=0;t<36000000;t+=2000)log.record(t,{t},()=>JSON.stringify([t,t/4,3,2,55,-82000,true,0,false]));
  assert.equal(log.rows.length,540);
  assert.equal(log.rows.at(-1).tablet.appCpuPercentOfOneCore,25);
  assert.equal(log.rows.at(-1).tablet.netBatteryMa,-82);
  log.record(36000000,{},()=>JSON.stringify([0,0,0,0,-1,-2147483648,false,-1,false]));
  assert.equal(log.rows.at(-1).tablet.netBatteryMa,null);
  assert.equal(log.rows.at(-1).tablet.thermalStatus,null);
});
test('standalone desk can pace an inactive thumbnail without limiting Bridge or active tracking',()=>{
  const ctx={people:true,deskIdle:true,thumbnail:true};
  const rate=extra=>decideProfile(0,0,steady,{...ctx,...extra}).rate;
  assert.equal(rate({}),10);
  for(const extra of [{moving:true},{reverse:true},{speed:1},{thumbnail:false},{deskIdle:false}])
    assert.equal(rate(extra),20);
});
test('Bridge immediately leaves parked preview pacing without overriding link or heat limits',()=>{
  const stats=new LinkStats(0);
  for(const [level,temperature,expected] of [[0,50,20],[3,49,10],[0,76,12]]){
    stats.profile=decideProfile(level,0,steady,{parked:true,thumbnail:true,temperature});
    assert.equal(stats.profile.rate,temperature>=75?12:10);
    stats.fullView(500);
    assert.equal(stats.profile.rate,expected);
  }
});
test('one replaced JPEG in 20 allows recovery from 10 fps, persistent loss prevents it',()=>{
  const window={...steady,age:120,decode:38,received:20,fps:9.5,expected:10,replaced:1};
  const ctx={dynamic:true};
  assert.equal(decideProfile(4,2,window,ctx).rate,15);
  for(const issue of [{replaced:2},{age:160},{decode:55},{restarts:1}]){
    const held=decideProfile(4,2,{...window,...issue},ctx);
    assert.equal(held.good,0);assert.equal(held.rate,10);
  }
});
test('adapt quality first, recover only after sustained improvement',()=>{
  let profile={level:0,good:0};
  const step=stats=>profile=decideProfile(profile.level,profile.good,stats,{dynamic:true});
  const slow={...steady,age:260};
  for(const [quality,rate] of [[42,20],[34,20],[34,15],[34,10],[34,10]]){
    step(slow);assert.equal(profile.quality,quality);assert.equal(profile.rate,rate);
  }
  for(let i=0;i<12;i++){
    step(steady);assert.equal(profile.level,4-Math.floor((i+1)/3));
  }
  assert.equal(profile.quality,50);assert.equal(profile.rate,20);
});
test('priority, thermal cap, parked preview and stock encoder behavior',()=>{
  const rate=ctx=>decideProfile(0,0,steady,{parked:true,thumbnail:true,...ctx}).rate;
  assert.equal(rate({}),10);
  for(const ctx of [{people:true},{moving:true},{speed:12},{reverse:true},{thumbnail:false}])assert.equal(rate(ctx),20);
  assert.equal(rate({people:true,temperature:78}),12);
  assert.equal(decideProfile(3,0,steady,{dynamic:true,people:true}).quality,42);
  assert.equal(decideProfile(3,0,steady,{dynamic:true,reverse:true}).quality,42);
  assert.equal(decideProfile(0,0,{...steady,decode:90},{}).rate,15);
  assert.equal(decideProfile(0,0,{...steady,replaced:15},{}).rate,15);
});
test('slow JPEG decoder holds one successor, disposes old images and never draws after close',async()=>{
  const stats=new LinkStats(0),paint=[],closed=[];
  let finish;
  const queue=latestJPEG({stats,decode:n=>new Promise(resolve=>{finish=()=>resolve({close:()=>closed.push(n)});}),
    display:(_,n)=>paint.push(n),expired:n=>n===5,onError:assert.fail});
  queue.push(1);queue.push(2);queue.push(3);queue.push(4);finish();await turn();
  finish();await turn();queue.push(5);queue.push(6);queue.close();finish();await turn();
  assert.deepEqual(paint,[1,4]);assert.deepEqual(closed,[1,4,6]);assert.equal(stats.replaced,2);assert.equal(stats.stale,1);
});
test('counter wrap, payload rate, p90 and camera restart',()=>{
  const stats=new LinkStats(0);
  for(const seq of [0xffffffff,0,3,1])stats.packet(250000,seq);
  stats.displayed(120);stats.displayed(170);stats.timing('2/250/255');
  stats.frames=40;stats.ages=[5,10,20,15,25,30,35,50,160,200];
  assert.equal(stats.sample(1999,{}),null);
  const s=stats.sample(2000,{enabled:true});
  assert.equal(s.intervalP90Ms,50);assert.equal(s.publication.piMs,5);
  assert.equal(s.age,160);assert.equal(s.mbps,4);assert.equal(s.gaps,2);
});
test('pacing is per client and expires, quality file has a bounded lifetime',t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-link-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let now=90;const link=linkProfile(dir,true,()=>now);
  link.update('a','1/5');assert.equal(link.rate('a'),20);
  link.update('a','15/42');assert.equal(link.rate('a'),15);assert.equal(link.rate('b'),20);
  assert.equal(readFileSync(join(dir,'stream-quality'),'utf8'),'5090 42\n');
  now=5200;assert.equal(link.rate('a'),20);
});
test('paired reports only, gzip negotiation and parked-only AVC tests',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rd01-test-'));
  const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
  station.auto=false;
  for(let i=0;i<10;i++)station.log('Camera observations available');
  process.env.RD01_DYNAMIC_JPEG='1';process.env.RD01_AVC_TRIAL='1';
  const server=makeMonitor({station,store,directory:dir,token:'fixture-only-0123456789-abcdef-987654321'});
  t.after(()=>{server.close();server.closeAllConnections();rmSync(dir,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const headers={Authorization:'Bearer fixture-only-0123456789-abcdef-987654321','X-RD01-Profile':'15/42'};
  const get=(path,extra)=>fetch(url+path,{headers:{...headers,...extra}});
  assert.equal((await fetch(url+'/api/station',{headers:{'X-RD01-Profile':'10/34'}})).status,401);
  assert.equal(existsSync(join(dir,'stream-quality')),false);
  const json=await get('/api/station',{'Accept-Encoding':'gzip'});
  assert.equal(json.headers.get('content-encoding'),'gzip');
  assert.equal((await json.json()).status.read_only,true);
  assert.equal((await get('/api/station',{'Accept-Encoding':'gzip;q=0'})).headers.get('content-encoding'),null);
  assert.equal((await fetch(url+'/api/video/avc')).status,401);
  assert.equal((await get('/api/video/avc',{'X-RD01-Trial':'4'})).status,403);
  station.setMode('parked');
  station.car={snapshot:()=>({speed_kph:3,gear:'P'})};
  assert.equal((await get('/api/video/avc',{'X-RD01-Trial':'4'})).status,403);
  station.car=null;
  assert.equal((await get('/api/video/avc',{'X-RD01-Trial':'7'})).status,403);
  assert.equal((await get('/api/video/avc',{'X-RD01-Trial':'4'})).status,503);
  assert.throws(()=>avcArgs(100));
  for(const n of [2,4,6]){
    const args=avcArgs(n);
    assert.ok(args.includes('h264')&&args.includes('--inline')&&args.includes('--post-process-file'));
    assert.equal(args[args.indexOf('--bitrate')+1],String(n*1000000));
  }
});

test('surface batches record actual frame intervals independent of diagnostics polling',()=>{
  for(const fps of [20,30]){
    const stats=new LinkStats(0);
    let posts=0,previous=0;
    for(let n=1;n<=10;n++){
      const data=Array(12).fill(0),count=fps/5;
      for(let i=0;i<count;i++){
        const now=Math.round(++posts*1000/fps);
        data.push(previous===0?-1:now-previous,32,7,9,1);
        previous=now;
      }
      stats.surfaceBatch(data,count);
      stats.received+=count;stats.frames+=count;
    }
    const s=stats.sample(2000,{enabled:false});
    assert.equal(s.intervalCount,2*fps-1);
    assert.equal(s.intervalP90Ms,Math.ceil(1000/fps));
    assert.equal(s.longestIntervalMs,s.intervalP90Ms);
    assert.equal(s.fps,fps);
    assert.equal(s.age,32);assert.equal(s.decode,7);assert.equal(s.renderP90Ms,9);
    assert.equal(s.queueWaitP90Ms,1);assert.equal(s.untimedPosts,0);
    assert.equal(stats.sample(4000,{enabled:false}).intervalP90Ms,null);
  }
});
test('a paused diagnostics reader cannot invent timing for missing posts',()=>{
  const stats=new LinkStats(0),header=Array(12).fill(0);
  stats.surfaceBatch([...header,50,31,6,10,0,100,30,7,9,1],5);
  const s=stats.sample(2000,{enabled:false});
  assert.equal(s.untimedPosts,3);
  assert.equal(s.longestIntervalMs,100);
  assert.throws(()=>stats.surfaceBatch([...header,1],1));
  assert.throws(()=>stats.surfaceBatch([...header,...Array(165).fill(0)],40));
});

test('native cadence uses post timestamps while the adaptive rate includes stalls',()=>{
  const stats=new LinkStats(0);
  const batch=Array(12).fill(0);
  for(let i=0;i<20;i++)batch.push(50,33,7,9,1);
  stats.surfaceBatch(batch,20);
  stats.frames=20;stats.received=20;
  const first=stats.sample(2100,{enabled:true});
  assert.equal(first.postFps,20);
  assert.ok(first.fps<10);
  assert.equal(stats.profile.level,1);
  stats.surfaceBatch(batch,22);
  assert.equal(stats.sample(4200,{enabled:false}).postFps,null);
  assert.equal(stats.sample(6300,{enabled:false}).postFps,null);
});
test('minute history preserves bursts and separates missing measurements from zero',()=>{
  const h=new RunHistory();
  for(const t of [0,2000,4000,60000,120000]){
    const burst=t===4000;
    h.record(t,{windowMs:2000,restarts:burst?1:0,stale:burst?3:0,
      longestIntervalMs:burst?400:t===120000?null:50,stationRttMs:burst?188:10},()=>null);
  }
  assert.deepEqual(h.rows[1].period,{windows:3,reportedMs:6000,restarts:1,
    stale:3,replaced:0,untimedPosts:0,longestIntervalMs:400,peakRttMs:188});
  assert.equal(h.rows[2].period.longestIntervalMs,null);
  assert.equal(h.rows[2].period.stale,0);
});
