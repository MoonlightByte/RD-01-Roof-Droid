import test from 'node:test';
import assert from 'node:assert/strict';
import {checks} from '../public/boot-check.mjs';
import {Playback} from '../public/bench.mjs';
import {VehicleFeed} from '../host/vehicle-feed.mjs';

test('Bridge distinguishes a live picture, a stale Pico and an unhomed but healthy controller',()=>{
  assert.deepEqual(checks(null,0,Infinity).flags,[true,false,false,false,false]);
  const c={state:'UNHOMED',age_ms:15,sensors_valid:true,hall_ready:true,faults:[]};
  const r={status:{controller:c,camera:{status:'observing'}},camera:{frame_age_ms:50}};
  assert.equal(checks(r,12,Infinity).count,4);
  assert.equal(checks(r,12,20).count,5);
  c.age_ms=348;
  assert.equal(checks(r,12,20).flags[2],false);
  c.age_ms=5;
  c.faults.push('driver');
  assert.ok(checks(r,12,20).fault);
  c.faults.length=0;
  r.camera.frame_age_ms=745;
  assert.equal(checks(r,12,20).flags[3],false);
});

const gear=[100,50,'gear',{gear:'R'}],rear=[150,101,'reverse',{reverse:true}];
const create=(rows,last=8000)=>new Playback({rows,last},VehicleFeed);
function tick(run,ms,yaw=0,rate=0,frame=45){
  return run.tick(ms,{heading:yaw,rate,valid:true,referenced:true,age:.05},15,frame);
}
test('honor response times, handle extra voltages and require both fresh reverse signals',()=>{
  const run=create([[25,25,'volts',{adapter_v:13}],gear,rear]);
  assert.equal(tick(run,99).car.gear,undefined);
  assert.equal(run.read,0);
  assert.equal(tick(run,100).cue,null);
  assert.equal(tick(run,150).cue,'rear');
  assert.equal(tick(run,250).goal,0);
  assert.equal(tick(run,425).goal,180);
  assert.equal(run.read,2);
  assert.equal(run.windows,1);
  assert.equal(run.targets,1);
  assert.equal(tick(run,1550,180).cue,null);
  assert.equal(tick(run,2000,180).goal,180);
  assert.equal(tick(run,5550,180).goal,0);
});
test('a stale picture blocks a new turn, a reset clears old gear and a new run starts empty',()=>{
  const source=[gear,rear,[500,500,'reset',null],[520,500,'reverse',{reverse:true}]];
  const run=create(source);
  tick(run,150);
  assert.equal(tick(run,450,0,0,501).goal,0);
  assert.equal(tick(run,530).cue,null);
  assert.equal(run.read,3);
  assert.equal(tick(create(source),0).cue,null);
});
test('while feedback is missing, a moving head brakes with the configured ramp and the end restores forward',()=>{
  const run=create([gear,rear],2600);
  tick(run,150);
  assert.equal(tick(run,425).goal,180);
  assert.equal(tick(run,1650,33,18).goal,38);
  assert.equal(tick(run,2400,38).goal,38);
  assert.equal(tick(run,2600,38).goal,0);
});
test('hazards and contradictory reverse status do not start a look',()=>{
  const run=create([gear,[150,120,'reverse',{reverse:false}],
    [500,460,'gear',{gear:'D'}],[550,500,'stalk',{indicator:'right',hazards:true}]]);
  for(const t of [150,425,550,825])assert.equal(tick(run,t).cue,null);
  assert.equal(run.targets,0);
});

test('short suite retains all 12 requested bearings and their original dwell intervals',async()=>{
  const {turnCases}=await import('../public/bench.mjs');
  const {readFileSync}=await import('node:fs');
  const list=readFileSync(new URL('./hall-reversal/targets.txt',import.meta.url),'utf8')
    .trim().split(/\r?\n/).map(row=>row.split(' ').map(Number));
  const expected=[];
  for(let i=0;i<list.length-1;i+=2){
    const [t,a]=list[i],[end,back]=list[i+1];
    assert.equal(back,0);
    expected.push([a===180?180:a>180?a-360:a,end-t]);
  }
  assert.deepEqual(turnCases.slice(3).map(c=>c.slice(1)),expected);
  assert.deepEqual(turnCases.slice(0,3).map(c=>c.slice(1)),[[17,276],[-17,276],[-17,225]]);
});
