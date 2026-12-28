// Run with a LOCAL recorder log. Only counts and distributions go to stdout.
import fs from 'node:fs';
import {VehicleFeed,reads,decode} from '../host/vehicle-feed.mjs';
import {Driver} from '../public/driver.mjs';
const input=process.argv[2];
if(!input)throw Error('Provide a local S24 TSV log.');
const names=new Map(Object.entries(reads).map(([k,id])=>[id,k]));
const driver=new Driver(),feed=new VehicleFeed(),samples={},actions={},torque=[],rate=[];
const pairs=[],wide=[],events={};
let prior=null,last=null,start=-1,ind=null;
for(const row of fs.readFileSync(input,'utf8').split(/\r?\n/)){
  const [ms,mod,id,state,raw]=row.split('\t'),name=names.get(mod+id),at=Number(ms);
  if(!name||state!=='ok'||!raw||!Number.isFinite(at))continue;
  if(last>at)throw Error('Out of sequence');
  last=at;
  const data=decode(name,Buffer.from(raw,'hex'));feed.put(name,data,at,at);
  if(!data)continue;
  samples[name]=(samples[name]||0)+1;
  if(name==='torque'){prior={at,value:Math.abs(data.torque_nm)};torque.push(prior.value);}
  if(name==='angle'){
    const r=Math.abs(data.steering_rate);rate.push(r);
    if(prior&&at>prior.at&&at-prior.at<=2500){
      const row={effort:prior.value>=2,turn:r>=10,lag:at-prior.at};
      wide.push(row);
      if(row.lag<=1500)pairs.push(row);
    }
    prior=null;
  }
  if(name==='stalk'&&ind!==data.indicator){ind=data.indicator;if(ind!=='off')start=at;}
  const v={...feed.snapshot(at),link:'ok'};
  // Pose is a fixed hypothetical forward reference. No hardware is addressed.
  const out=driver.observe(v,at,Date.UTC(2026,11,22,16)+at,
     {pose:{heading:0,rate:0,valid:true,referenced:true,age:.05}});
  if(out.decision.target!=null){
    actions[out.decision.action]=(actions[out.decision.action]||0)+1;
    if(out.kind!=='reverse')events[start]=true;
  }
}
const q=a=>[.5,.9,1].map(p=>a.sort((x,y)=>x-y)[Math.floor((a.length-1)*p)]);
const group=a=>({samples:a.length,nextRateAtLeast10:a.filter(p=>p.turn).length});
console.log(JSON.stringify({samples,absTorqueNm:q(torque),absRate:q(rate),pairs:pairs.length,
  effort:group(pairs.filter(p=>p.effort)),other:group(pairs.filter(p=>!p.effort)),
  exploratory2500:{effort:group(wide.filter(p=>p.effort)),other:group(wide.filter(p=>!p.effort)),intervalMs:q(wide.map(p=>p.lag))},actions,distinctIndications:Object.keys(events).length,
  learnedWindows:driver.memory.windows.length,styleRows:driver.memory.style.length},null,2));
