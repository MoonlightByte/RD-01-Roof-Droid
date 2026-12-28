import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {ObservationStore,monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {encodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
import {makeMonitor,telemetryReader} from '../host/monitor.mjs';
import {Station} from '../host/station.mjs';

test('passive monitor waits for advancing telemetry and drops old or invalid positions',()=>{
  let now=1000;
  const store=new ObservationStore(()=>now),reader=telemetryReader(store,()=>now);
  const send=(uptime,boot='abcdef12')=>reader.push(Buffer.from(encodeLine(
    ['RV2','T',boot,uptime,9,2,-1,0,0,1,2500,1,1,0,0,0,1])));
  reader.push(Buffer.from('partial line\n'));
  send(101);
  assert.equal(store.snapshot().controller,null);
  now+=100;send(201);
  const head=store.snapshot().controller;
  assert.equal(head.state,'HARD_FAULT');
  assert.deepEqual(head.faults,['sensor-wiring']);
  assert.equal(head.yaw_deg,null);
  now+=400;send(201);
  now+=400;assert.equal(store.snapshot().controller,null);
  send(1001);assert.equal(store.snapshot().controller,null);
  now+=100;send(1101);assert.equal(store.snapshot().controller.uptime_ms,1101);
  now+=100;send(1,'1234abcd');assert.equal(store.snapshot().controller,null);
});

test('paired monitor serves pictures in both modes without a Pico or any control interface',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'rd01-camera-'));
  const store=new ObservationStore(),station=new Station({store,clock:monotonicMs,control:null});
  const token=randomBytes(24).toString('hex');
  const server=makeMonitor({station,store,directory,token});
  t.after(async()=>{server.close();server.closeAllConnections();await rm(directory,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const get=path=>fetch(origin+path,{headers:{Authorization:'Bearer '+token}});
  station.receiver={read:()=>({x:100,y:200,stamp:300,precision:5,age:42})};
  const light={'X-RD01-Lux':'31'};
  await fetch(origin+'/api/station',{headers:light});
  assert.equal(station.cabinLight,undefined);
  for(const lux of ['-1','31.4','NaN','200001','1e3','0xFF','12, 24']){
    await fetch(origin+'/api/station',{headers:{Authorization:'Bearer '+token,'X-RD01-Lux':lux}});
    assert.equal(station.cabinLight,undefined);
  }
  await fetch(origin+'/api/station',{headers:{...light,Authorization:'Bearer '+token}});
  assert.equal(station.cabinLight.lux,31);
  assert.ok(station.cabinLight.at<=monotonicMs());
  const pos={'X-RD01-Position':'1'};
  assert.equal((await fetch(origin+'/api/station',{headers:pos})).headers.get('X-RD01-Fix'),null);
  assert.equal((await get('/api/station')).headers.get('X-RD01-Fix'),null);
  const response=await fetch(origin+'/api/station',{headers:{...pos,Authorization:'Bearer '+token}});
  assert.deepEqual(JSON.parse(response.headers.get('X-RD01-Fix')),station.receiver.read());
  assert.equal((await response.json()).receiver,undefined);
  const post=path=>fetch(origin+path,{method:'POST',headers:{origin,Authorization:'Bearer '+token}});
  assert.equal((await fetch(origin+'/api/snapshot')).status,401);
  assert.equal((await fetch(origin+'/api/video')).status,401);
  assert.equal((await post('/api/video')).status,405);
  const info=await (await get('/api/info')).json();
  assert.equal(info.read_only,true);assert.equal(info.simulation,false);
  assert.equal((await get('/sim/state')).status,404);
  assert.equal((await post('/api/control/acquire')).status,403);
  assert.equal((await post('/api/station/auto')).status,403);
  const data=Buffer.from([255,216,255,217]);
  const meta={schema:1,sequence:17,sha256:createHash('sha256').update(data).digest('hex')};
  const publish=published_mono_ms=>writeFile(join(directory,'snapshot.json'),JSON.stringify({...meta,published_mono_ms}));
  await writeFile(join(directory,'latest.jpg'),data);
  await publish(monotonicMs());
  for(const mode of ['under_way','parked']){
    station.setMode(mode);
    const report=await (await get('/api/station')).json();
    assert.equal(report.status.control,null);
    assert.equal(report.status.controller,null);
    assert.equal(report.mode.value,mode);
    const image=await get('/api/snapshot');
    assert.equal(image.status,200);
    assert.equal(image.headers.get('X-RD01-Snapshot-Sequence'),'17');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()),data);
  }
  const stream=await get('/api/video');
  assert.equal(stream.status,200);
  const reader=stream.body.getReader();
  let payload=Buffer.alloc(0);
  while(payload.length<16){
    const {value,done}=await reader.read();
    assert.equal(done,false);
    payload=Buffer.concat([payload,value]);
  }
  assert.equal(payload.readUInt32BE(0),4);
  assert.equal(payload.readUInt32BE(4),17);
  assert.deepEqual(payload.subarray(12,16),data);
  await reader.cancel();
  await publish(monotonicMs()-2000);
  assert.equal((await get('/api/snapshot')).status,503);
});
