import test from 'node:test';
import assert from 'node:assert/strict';
import {bootPanel} from '../public/boot-check.mjs';

test('Offline scan assistance is foreground only, optional, and pauses on the local lease',t=>{
  const nodes=new Map();
  const get=id=>{
    if(!nodes.has(id))nodes.set(id,{classList:{toggle(){}},children:[],setAttribute(){},append(){},insertBefore(){}});
    return nodes.get(id);
  };
  let time=0,tick,allowed=false;
  const scans=[],marks=[];
  const originals={document:globalThis.document,performance:globalThis.performance,setInterval:globalThis.setInterval};
  t.after(()=>Object.assign(globalThis,originals));
  globalThis.document={getElementById:get,hidden:false};
  globalThis.performance={now:()=>time};
  globalThis.setInterval=fn=>{tick=fn;};
  const panel=bootPanel({commissioning:s=>marks.push(s),scanAllowed:()=>allowed,
    rescanLink:ask=>scans.push([time,ask])});
  panel.offline();
  const advance=ms=>{time=ms;tick();};
  advance(3000);
  assert.equal(get('power-scan').hidden,false);
  get('power-scan').onclick({isTrusted:false});
  assert.deepEqual(scans,[]);
  allowed=true;
  advance(35000);
  advance(57000);
  assert.deepEqual(scans,[[35000,false],[57000,false]]);
  panel.localLink(true);
  advance(103000);
  assert.deepEqual(marks,['BOOT,wifi,57000']);
  assert.equal(scans.length,2);
  assert.match(get('power-time').textContent,/^1\/5/);
  panel.localLink(false);
  document.hidden=true;
  advance(107000);
  assert.equal(scans.length,2);
  document.hidden=false;
  advance(108000);
  assert.equal(scans.length,3);
  panel.update({status:{camera:{status:'observing'}},camera:{frame_age_ms:15}},10,Infinity);
  advance(155000);
  assert.equal(scans.length,3);
  assert.equal(marks.at(-1),'BOOT,station,108000');
});
