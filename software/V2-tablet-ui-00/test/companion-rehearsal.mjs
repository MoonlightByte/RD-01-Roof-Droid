// Memory-only RP2040. No device I/O or persistent calibration.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {World} from '../../V2-simulator-00/src/world.mjs';
import {CommissionClient} from '../../V2-commission-home-04-owner/host/client.mjs';
import {qualify} from '../../V2-commission-home-04-owner/qualification/session.mjs';
import {Station} from '../host/station.mjs';
import {Companion} from '../host/companion.mjs';
import {companionPort} from '../host/companion-port.mjs';
import {HeadPosition} from '../host/position.mjs';

const w=new World({persist:false,enforceRelease:true,
  firmware:new URL('../../V2-commission-home-04/artifacts/rd01-motion-04.uf2',import.meta.url)});
const {bench,host}=w;host.detach();
const wait=ms=>w.sleep(ms),clock=host.now;
bench.head.deg=bench.head.commandDeg=15;
const cli=new CommissionClient({clock,timeout:6000,send:line=>bench.hostToPico(Buffer.from(line))});
bench.fromPico=b=>cli.bytes([b]);
async function run(){
  console.log('SIMULATION · calibration on memory-only Motion-04');
  await wait(650);
  const evidence=JSON.parse(readFileSync(new URL('../../V2-commission-home-04-owner/qualification/physical.json',import.meta.url)));
  await qualify({cli,evidence,wait,present:()=>true,log:()=>{},review:async phrase=>phrase});
  const journal=bench.board.journal();
  const previousCentre=bench.head.deg;
  console.log("Simulated calibrated centre",previousCentre);
  const short=process.argv.includes('--short-home');
  const relink=short||process.argv.includes('--relink');
  bench.board.setPower(false);await wait(1200);
  if(relink||process.argv.includes('--upgrade')){
    const next=bench.board.constructor.flashFromUf2(readFileSync(
      new URL(short?'../../V2-commission-home-07/artifacts/rd01-motion-07.uf2':relink?'../../V2-commission-home-06/artifacts/rd01-motion-06.uf2':'../../V2-commission-home-05/artifacts/rd01-motion-05.uf2',import.meta.url)));
    bench.board.flash.set(next.subarray(0,0x1fe000));
    bench.setFault('driverUartCut',true);
  }
  if(short)bench.setHead(previousCentre-64);
  bench.board.setPower(true);bench.tmc.powerOn();
  if(relink||process.argv.includes('--upgrade')){
    await wait(525);bench.setFault('driverUartCut',false);
    assert.deepEqual(bench.board.journal(),journal);
  }
  const flashBefore={...bench.board.qspi.stats};
  const st=new Station({store:host.store,clock,control:null});
  if(short){
    // The same position reader as the Pi with an in-memory previous boot.
    const saved=new HeadPosition(undefined,clock);
    saved.commissioning=true;
    saved.save=()=>{saved.dirty=false;};
    assert.ok(saved.update({boot:'abcddcba',time:12345,raw:0,total:0,yaw:296000},
      {boot:'abcddcba',uptime_ms:12345,reference_valid:true,sensors_valid:true,faults:[]}));
    st.position=saved;
  }
  const commands=[];
  const port=companionPort(st,async line=>{
    if(line.startsWith('RV2|C|')&&!line.includes('HEARTBEAT'))commands.push(line.split('|').slice(5,7));
    if(line.startsWith('RV2|K|'))assert.match(line,/\|READ\|/);
    bench.hostToPico(Buffer.from(line));
  });
  bench.fromPico=b=>port.reader.push([b]);
  const brain=st.companion=new Companion(st,{port,random:()=>.8});
  const loop=async(ms,token,resting=false)=>{
    for(let t=0;t<ms;t+=50){
      // Complete the controller tick first. An intentional sleep can finish
      // exactly on a renewal boundary. It must already have released motion.
      brain.tick();
      if(resting&&!brain.session){
        assert.equal(brain.reason,'Resting');assert.equal(brain.state,'asleep');return;
      }
      if(token&&t%200===0){
        assert.ok(brain.session,JSON.stringify([brain.snapshot(),port.control.snapshot(),commands]));
        brain.request({action:'keep',token});
      }
      port.tick();await wait(50);
      assert.equal(bench.snapshot().lamp_on,false);
    }
  };
  await loop(5000);
  brain.request({action:'mode',mode:'desk'});
  if(relink||process.argv.includes('--upgrade')){
    const d=port.driver();
    assert.equal(d.firmware,short?7:relink?6:5);
    assert.equal(d.first_error,null);
    assert.equal(d.startup.configured,true);
    assert.equal(d.startup.wait_code,2);
    assert.ok(d.startup.probes>2);
    assert.deepEqual(bench.board.journal(),journal);
    console.log('PASS simulated upgrade, calibration retained, delayed startup',d.firmware,d.startup);
  }
  console.log('SIMULATED ready check',brain.snapshot(),port.driver());
  const prep=brain.request({action:'prepare'});
  assert.equal(bench.driverEnabled,false);assert.deepEqual(commands,[]);
  const {token}=brain.request({action:'start',token:prep.token,clear:true});
  const began=clock();
  for(let t=0;t<70000&&!brain.session?.ready;t+=200)await loop(200,token);
  assert.ok(brain.session?.ready);
  if(short){
    assert.deepEqual(commands[0],['ENABLE','1']);
    assert.ok(clock()-began<15000);
    console.log("Simulated cold centre",bench.head.deg,"yaw",st.store.snapshot().controller.yaw_deg);
    assert.ok(Math.abs((bench.head.deg-previousCentre+540)%360-180)<1);
    console.log('PASS cold 296 degrees took the short clockwise approach in',clock()-began,'ms');
  }
  console.log('PASS simulated cold start, diagnostics, explicit enable and HOME',bench.head.deg);
  const home=bench.head.deg;
  const checkForward=()=>{
    const yaw=st.store.snapshot().controller?.yaw_deg;
    console.log('Forward check', {home,physical:bench.head.deg,yaw,commands});
    assert.ok(Number.isFinite(yaw)&&Math.abs((yaw+540)%360-180)<1);
    assert.ok(Math.abs((bench.head.deg-home+540)%360-180)<1);
  };
  brain.request({action:'call',token});
  await loop(6000,token);
  assert.ok(commands.some(([a,n])=>a==='YAW'&&n==='5000'));
  checkForward();
  console.log('PASS simulated acknowledgement and forward return');
  const frame=host.cameraFrame.bind(host);
  let walkers=[];
  // Bearings are measured from the physical home position. Reproject the
  // room as the simulated head turns instead of gluing a box to a pixel.
  host.cameraFrame=t=>({...frame(t),detections:walkers.flatMap(deg=>{
    const offset=(deg+home-bench.head.deg+540)%360-180;
    if(Math.abs(offset)>30)return [];
    return [{name:'person',confidence:.91,x:Math.round(595+1280*offset/66),y:100,w:90,h:370}];
  })});
  const closeTo=deg=>{
    const error=Math.abs((deg+home-bench.head.deg+540)%360-180);
    assert.ok(error<=11,JSON.stringify([error,bench.head.deg,brain.snapshot(),commands]));
  };
  for(let i=0;i<=30;i++){walkers=[2*i];await loop(200,token);}
  await loop(2500,token);
  closeTo(60);
  console.log('PASS simulated walk past old 32 degree limit',bench.head.deg);
  for(let i=1;i<=5;i++){walkers=[60+4*i];await loop(200,token);}
  walkers=[];await loop(1900,token);
  console.log('Lost subject',brain.snapshot().tracking,bench.head.deg);
  assert.equal(brain.snapshot().tracking.state,'searching');
  walkers=[95];await loop(3000,token);closeTo(95);
  assert.equal(brain.snapshot().tracking.people,1);
  console.log('PASS reacquired during search',bench.head.deg);
  walkers=[95,115];await loop(3000,token);closeTo(105);
  assert.equal(brain.snapshot().tracking.people,2);
  console.log('PASS centered pair',bench.head.deg);
  walkers=[105];await loop(1000,token);
  for(let i=1;i<=180;i++){
    walkers=[105+2*i];await loop(200,token);
    const error=Math.abs((walkers[0]+home-bench.head.deg+540)%360-180);
    assert.ok(error<20,JSON.stringify([i,error,brain.snapshot()]));
  }
  await loop(2000,token);closeTo(105);
  const turns=commands.filter(([act])=>act==='YAW').length;
  assert.ok(turns>24&&port.control.records.size<=32);
  console.log('PASS simulated full lap through zero, session retained',turns,'yaw commands');
  walkers=[];
  brain.request({action:'sleep',token});
  for(let t=0;t<11000&&brain.session;t+=200)await loop(200,token,true);
  await loop(1000);
  assert.equal(brain.state,'asleep');assert.equal(bench.driverEnabled,false);
  checkForward();
  console.log('PASS sleep returned forward and halted');
  brain.request({action:'wake'});
  const car={link:'ok',values_assumed:false,age_ms:100,gear:'D',indicator:'left',speed_kph:0,state:'stopped'};
  st.car={snapshot:()=>car};st.observe();
  assert.equal(st.mode.value,'under_way');
  const next=brain.request({action:'prepare'});
  const again=brain.request({action:'start',token:next.token,clear:true});
  const verifyView=async (deg,ms)=>{
    await loop(ms,again.token);
    const c=st.store.snapshot().controller;
    assert.equal(c.state,'READY',JSON.stringify(commands));
    assert.ok(Math.abs((c.yaw_deg-deg+540)%360-180)<1,JSON.stringify([c,commands]));
    console.log('PASS simulated',car.gear,car.speed_kph,'km/h · camera yaw',c.yaw_deg);
  };
  await verifyView(320,7500);
  car.indicator='right';car.speed_kph=110;car.state='moving';
  await verifyView(90,12500);
  car.indicator=null;await verifyView(0,7000);
  car.gear='R';car.speed_kph=5;car.state='reversing';
  await verifyView(180,12500);
  car.gear='D';car.speed_kph=0;car.state='stopped';car.indicator='left';
  await loop(1800,again.token);await loop(1600);
  assert.equal(brain.session,null);assert.equal(bench.driverEnabled,false);
  assert.equal(st.store.snapshot().controller.state,'HALTED');
  assert.deepEqual(bench.board.qspi.stats,flashBefore);
  console.log('PASS loss of supervision halted, no lamp or calibration writes during session',commands);
}
let done=false;
const work=run().finally(()=>{done=true});work.catch(()=>{});
while(!done&&w.ms<420000)await w.advance(25);
assert.ok(done);await work;
