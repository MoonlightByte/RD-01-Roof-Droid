// The dongle here is PRETEND: it answers the way I read the ELM327 manual, not the way a real
// vLinker MC+ was seen to answer. These tests check our side of the conversation only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDongle,parseReply} from '../host/bluez.mjs';
import {decode} from '../host/carlink.mjs';

function pretendDongle({awake=true,dead=false}={}){
  const sent=[];let opens=0;
  const replies={'22DEDD':['61AF10462DEDD08'],'22D107':['660F10562D10701F4'],
    '22DCDD':['656F1100B62DCDD0100','656F121000000000002']};
  const open=(address,{onData})=>{opens++;return {close(){},write(text){
    const c=text.trim();sent.push(c);if(dead)return;
    const lines=c.startsWith('AT')?[c==='ATZ'?'ELM327 v2.2':'OK']:awake?replies[c]:['NO DATA'];
    setImmediate(()=>onData(lines.join('\r')+'\r\r>'));
  }};};
  return {open,sent,opens:()=>opens};
}
const A='AA:BB:CC:DD:EE:FF';

test('reads gear, speed and doors and only ever sends service 22',async()=>{
  const fake=pretendDongle(),dongle=makeDongle({open:fake.open});
  assert.deepEqual(decode('gear',await dongle.request(A,'1A','DEDD')),{gear:'P',gear_raw:8});
  assert.equal(decode('speed',await dongle.request(A,'60','D107')).speed_kph,50);
  const doors=decode('doors',await dongle.request(A,'56','DCDD'));           // two-frame reply
  assert.deepEqual(doors.open,['driver door']);assert.equal(doors.locked,true);
  assert.equal(fake.opens(),1);
  assert.ok(fake.sent.includes('ATCEA1A')&&fake.sent.includes('ATCRA61A')&&fake.sent.includes('ATFCSD56300000'));
  assert.deepEqual(fake.sent.filter(c=>!c.startsWith('AT')),['22DEDD','22D107','22DCDD']);
});

test('a silent car gives null, a silent dongle throws and reconnects next time',async()=>{
  const asleep=pretendDongle({awake:false});
  assert.equal(await makeDongle({open:asleep.open}).request(A,'1A','DEDD'),null);
  const dead=pretendDongle({dead:true}),dongle=makeDongle({open:dead.open,timeout_ms:30});
  await assert.rejects(dongle.request(A,'1A','DEDD'),/did not answer/);
  await assert.rejects(dongle.request(A,'1A','DEDD'),/did not answer/);
  assert.equal(dead.opens(),2);
});

test('replies it cannot read are reported with the raw text',()=>{
  assert.throws(()=>parseReply(['663F1037F2231'],'D031'),/refused the read: 663F1037F2231/);
  assert.throws(()=>parseReply(['?'],'D031'),/not understood: \?/);
  assert.throws(()=>parseReply(['663F10462D03201'],'D031'),/not understood/);
});

test('bad addresses and reads never reach the dongle',async()=>{
  const fake=pretendDongle(),dongle=makeDongle({open:fake.open});
  await assert.rejects(dongle.request(A,'63','D0 31'),/Bad read/);
  assert.equal(fake.sent.length,0);
});
