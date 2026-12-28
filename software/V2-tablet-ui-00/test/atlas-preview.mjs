// Offline browser fixture only. Never shipped in the APK. Serve synthetic
// reports and images and reject all other traffic, including control POSTs.
import {empty} from '../public/journey.mjs';
const seed=empty(),start=Date.now();
seed.points=50;seed.config.capacity=27.2;seed.dusk=true;seed.blue=true;
seed.history=Array.from({length:10},(_,i)=>({
  at:start-86400000*i,from:i===9?'work':'home',to:i===9?'home':'work',mi:11,minutes:23,forecast:32,actual:33,
  baseline:3.6,eff:[4,3.6,3.7,3.4,3.9,3.5,3.8,3.5,3.6,3.4][i],used:2.75,award:5,cost:i===9?13:11,
  patches:i?[]:['Arlington'],fresh:i?[]:[609,610,611,571,572,532,533,534]
}));
seed.cells=[686,687,647,648,649,609,610,611,571,572,532,533,534,494,495,496,456,457,458,418,419,420,380,381,382,383,343];
seed.visits={'La Sierra':3,Arlington:5,Downtown:4,University:4};
seed.lastRound={picks:[0,1],scores:[4,3],rows:[[true,true],[false,true],[true,false],[true,true],[true,false]]};
localStorage.setItem('rd01-atlas-sim-v1',JSON.stringify(seed));
let state='park',serial=0;
const synthetic={home:{x:5680,y:13280},work:{x:20850,y:6900}};
let on=true;
window.RD01Location={
  read:()=>JSON.stringify({state:on?'GPS':'Off',enabled:on,source:'GPS',fix:on&&state!=='gap'?{...(state==='drive'?{x:9260,y:11200}:synthetic.work),age:200,precision:6,stamp:Math.floor(performance.now()/2000)*2000,speed:state==='drive'?9:0}:null}),
  saved:()=>JSON.stringify(synthetic),enable:v=>{on=v;},remember:()=> 'Sample places are fixed in the preview.'
};
window.RD01Voice={state:()=> 'listening',say:()=>{},hold:()=>{},listen:()=>{}};
const frame=Uint8Array.from(atob('__IMAGE__'),c=>c.charCodeAt());
window.fetch=async(path,options={})=>{
  if(options.method&&options.method!=='GET')throw Error('Simulation only');
  if(path==='/api/info')return Response.json({simulation:true,read_only:true});
  if(path==='/api/snapshot')return new Response(frame,{headers:{'Content-Type':'image/webp','X-RD01-Snapshot-Sequence':String(++serial)}});
  if(path!=='/api/station')throw Error('No external service');
  const moving=state==='drive',fault=state==='fault',missing=state==='missing';
  const controller={boot:'1234abcd',reference_valid:!fault,sensors_valid:!fault,state:fault?'HARD_FAULT':'READY',yaw_deg:0,age_ms:20,uptime_ms:65000,hall_ready:true,hall_active:true,temperature_valid:true,temperature_c:27,faults:fault?['sensor-wiring']:[]};
  return Response.json({schema:1,simulation:true,generated_mono_ms:performance.now(),events:[],observations:[{name:'possible cyclist',confidence:.91,bearing_deg:0,box:{x:.4,y:.38,w:.2,h:.28},age_ms:25}],
    mode:{source:'car',value:moving||missing?'under_way':'parked'},status:{schema:2,read_only:true,controller,alerts:[],camera:{status:'observing',counts:{}}},
    camera:{fov_deg:66,frame_age_ms:30},sim_turn:moving?'University Ave · Right in 0.6 mi':null,
    car:{link:'ok',age_ms:missing?60000:130,simulated:true,gear:moving?'D':'P',speed_kph:moving?32:0,soc_verified:true,soc_pct:moving?35:33,soc_age_ms:130,found:[]}
  });
};
window.scenario=s=>{state=s;};
const controls=document.createElement('div');controls.id='scenario-bar';
const label=document.createElement('b');label.textContent='RD01   /   SIMULATOR';controls.append(label);
for(const [k,n] of Object.entries({park:'Park',drive:'Drive',missing:'OBD stale',gap:'GPS gap',fault:'Head fault',restart:'Restart'})){
  const b=document.createElement('button');b.textContent=n;b.dataset.scenario=k;
  b.onclick=()=>{
    if(k==='restart'){location.reload();return;}
    state=k;
    if(k==='drive'){
      document.querySelector('#choose-place').value='home';
      document.querySelector('#set-route').click();
    }
  };
  controls.append(b);
}
document.body.append(controls);
