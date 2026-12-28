import assert from 'node:assert/strict';
import test from 'node:test';
import {VehicleFeed,decode} from '../host/vehicle-feed.mjs';
import {watchCue} from '../public/copilot.mjs';

const lamp=(left=0,right=0,hazard=0)=>{const b=new Uint8Array(20);b[6]=left;b[7]=right;b[18]=hazard;return decode('lamps',b);};
// Polls the way the real link does: the feed picks each question, 280 ms apart.
function drive({lever=()=>'off',lamps=()=>lamp(),speed=()=>0,gear=()=>'D'}){
  const f=new VehicleFeed(),asked=[],cues=[];let t=1000;
  return {f,asked,cues,run(until){
    while(t<until){
      const k=f.key(t,false),end=t+280;asked.push({t,k});
      const d={gear:{gear:gear(t)},stalk:{indicator:lever(t),tap:true},lamps:lamps(t),speed:{speed_kph:speed(t)},
        angle:{steering_deg:0,steering_rate:0},torque:{torque_nm:0},reverse:{reverse:gear(t)==='R'}}[k]??null;
      f.put(k,d,t,end);t=end;
      const v=f.snapshot(t);
      cues.push({t,cue:watchCue({...v,link:'ok',age_ms:v.age.gear,values_assumed:false},false)?.angle??null});
    }
    return this;
  },at(ms){return cues.findLast(c=>c.t<=ms)?.cue;}};
}
const bump=(from,side)=>t=>t>=from&&t<from+1100?side:'off';
test('lamp bytes give a side, hazards and nothing when dark',()=>{
  assert.equal(lamp(1).flashing,'left');assert.equal(lamp(0,1).flashing,'right');assert.equal(lamp().flashing,null);
  for(const d of [lamp(1,1),lamp(0,0,1),lamp(1,0,1)]){assert.equal(d.hazards,true);assert.equal(d.flashing,null);}
});
test('a bump with three flashes holds the look for the whole head turn, then ends',()=>{
  const r=drive({lever:bump(5000,'left'),lamps:t=>lamp(t>5000&&t<8000&&t%700<350?1:0),speed:()=>30}).run(30000);
  assert.equal(r.at(4900),null);
  for(let t=6800;t<14000;t+=300)assert.equal(r.at(t),320,String(t));
  assert.equal(r.at(20000),null);
  assert.ok(r.asked.filter(a=>a.k==='lamps'&&a.t>5000&&a.t<15000).length>=4);
});
test('waiting at a light keeps the look, up to a minute',()=>{
  const go=30000,r=drive({lever:bump(5000,'right'),speed:t=>t<go?0:20}).run(120000);
  for(let t=6800;t<go+3000;t+=500)assert.equal(r.at(t),35,String(t));
  assert.equal(r.at(go+13000),null);
  const parkedUp=drive({lever:bump(5000,'right')}).run(120000);
  assert.equal(parkedUp.at(60000),35);assert.equal(parkedUp.at(80000),null);
});
test('a flashing lamp starts and extends the look even when the lever read was missed',()=>{
  const r=drive({lamps:t=>lamp(t>5000&&t<40000?1:0),speed:()=>20}).run(60000);
  assert.equal(r.at(16000),320);assert.equal(r.at(39000),320);assert.equal(r.at(53000),null);
});
test('the other side, hazards and a gear change replace or end it',()=>{
  const both=drive({lever:t=>t>5000&&t<6100?'left':t>9000&&t<10100?'right':'off',speed:()=>20}).run(16000);
  assert.equal(both.at(8500),320);assert.equal(both.at(12000),35);
  const hazard=drive({lever:bump(5000,'left'),lamps:t=>lamp(1,t>8000?1:0),speed:()=>20}).run(16000);
  assert.equal(hazard.at(7900),320);assert.equal(hazard.at(12000),null);
  const reverse=drive({lever:bump(5000,'left'),gear:t=>t>8000?'R':'D'}).run(20000);
  assert.equal(reverse.at(12000),180);assert.equal(reverse.f.turn,null);
});
