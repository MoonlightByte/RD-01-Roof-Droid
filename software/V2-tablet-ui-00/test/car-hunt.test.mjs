import {createGame} from '../public/game.mjs';
import assert from 'node:assert/strict';
const canvas={width:1280,height:720};
let t=0,tick,requests=0,samples=0,offline=false;
globalThis.performance={now:()=>t};
globalThis.document={createElement:()=>({getContext:()=>({drawImage(source,x,y,w,h){assert.equal(source,canvas);assert.equal(w,160);assert.equal(h,90);samples++}})})};
globalThis.fetch=async url=>{assert.equal(url,'/api/snapshot');requests++;return {ok:true,blob:async()=>null}};
globalThis.createImageBitmap=async()=>({close(){}});
globalThis.requestAnimationFrame=()=>1;
globalThis.cancelAnimationFrame=()=>{};
globalThis.setInterval=(fn,ms)=>{assert.equal(ms,100);tick=fn;return 1};
const game=createGame({el:()=>({style:{},addEventListener(){},getContext(){return {}}}),say(){},sound:()=>null,visible:()=>false,visuals:()=>false,headDeg:()=>null,canFollow:()=>false,cameraFrame:()=>offline?null:{canvas,at:t},report:()=>({observations:[]})});
game.phrase('car hunt');
for(t=100;t<=60000;t+=100){tick();await new Promise(resolve=>setImmediate(resolve));}

assert.equal(requests,0);assert.equal(samples,120);
console.log('Trial: 60 simulated seconds of fresh canvas, local colour samples',samples,'extra GETs',requests);
offline=true;
for(;t<=67000;t+=100)tick();
assert.equal(samples,120);assert.equal(requests,0);
offline=false;tick();
assert.equal(samples,121);assert.equal(requests,0);
console.log('PASS no camera work during simulated outage and new local sample on recovery');
