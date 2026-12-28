import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.document??={getElementById:()=>null};
const {guardStatus,guardSpeed,WatchLog}=await import('../public/guard.mjs');
const report=(c={},more={})=>({generated_mono_ms:60000,observations:[],status:{camera:{status:'observing'},controller:{faults:[]}},companion:{mode:'sentry',events:[],...c},...more});
test('the guard screen says only what is truly watching',()=>{
  assert.equal(guardStatus(null),null);assert.equal(guardStatus(report({mode:'desk'})),null);
  assert.equal(guardStatus(report()).watch,'Camera is watching');
  const blind=guardStatus(report({},{status:{camera:{status:'unavailable'},controller:{faults:['driver']}}}));
  assert.equal(blind.watch,'Camera is not watching');assert.ok(blind.blind);assert.match(blind.note,/can’t turn · motor driver/);
  const rest=guardStatus(report({rest:{camera_off:true}},{status:{camera:{status:'unavailable'},controller:{faults:[]}}}));
  assert.match(rest.watch,/a knock wakes it/);assert.ok(rest.dim&&!rest.blind);
  assert.equal(guardStatus(report({events:[{at:55000,text:'Person entered view'}]})).alert,'Someone is in view');
  assert.equal(guardStatus(report({events:[{at:40000,text:'Person entered view'}]})).alert,'');
  assert.equal(guardStatus(report({rest:{looking:true}})).alert,'Knock felt');
});
test('the light goes round quicker for an alert and slower while the camera rests',()=>{
  assert.ok(guardSpeed({alert:'Knock felt'})>guardSpeed({})&&guardSpeed({})>guardSpeed({dim:true})&&guardSpeed({dim:true})>0);
});
test('the Sentry log keeps people, knocks and why the watch ended, once each',()=>{
  let kept='[]',wall=1e12;const make=()=>new WatchLog({load:()=>kept,save:t=>{kept=t;},clock:()=>wall});
  const say=(log,mode,mono,events=[],more={},rest={knocks:0})=>log.update({generated_mono_ms:mono,companion:{mode,events,rest},...more});
  let log=make();say(log,'desk',1000);say(log,'sentry',2000,[{at:1500,text:'Person entered view'}]);   // before the watch
  const e=[{at:3000,text:'Person entered view'},{at:3100,text:'Driver fault'}];
  say(log,'sentry',4000,e);say(log,'sentry',6000,e);say(log,'sentry',8000,e,{},{knocks:1});say(log,'sentry',9000,e,{},{knocks:1});
  assert.deepEqual(log.rows.map(r=>r.text),['Sentry on','Person seen','Knock felt']);assert.equal(log.rows[1].t,wall-1000);
  log=make();say(log,'sentry',10000,e,{},{knocks:1});assert.equal(log.rows.length,3);                    // page reloaded
  say(log,'sentry',500,[{at:400,text:'Person entered view'}]);say(log,'sentry',900,[{at:800,text:'Person entered view'}]);   // droid restarted
  assert.equal(log.rows.filter(r=>r.text==='Person seen').length,3);
  assert.match(say(log,'parked',1200,[],{car:{link:'ok',locked:false,gear:'P',state:'parked'}}),/car unlocked · 2 events/);
  say(log,'sentry',1300);assert.match(say(log,'driving',1400,[],{car:{link:'ok',state:'under_way',gear:'D',locked:false}}),/car started · nothing/);
  assert.equal(new WatchLog({load:()=>'{broken',save:()=>{throw Error('full');}}).rows.length,0);
});
