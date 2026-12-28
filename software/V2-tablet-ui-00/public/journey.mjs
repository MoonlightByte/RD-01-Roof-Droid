// Local trip ledger. No precise coordinates, images, plates or headings in the ledger.
// The current GPS fix lives in memory. Atlas cells are optional approximate location history.
const finite=Number.isFinite;
const between=(v,a,b)=>finite(v)&&v>=a&&v<=b;
export const choices=['Blue car','White truck','Bus','Red car','Truck'];
export const districts=[['La Sierra',5400,13600],['Arlington',9100,11500],['Downtown',15800,6000],
  ['University',20850,6900],['Jurupa Valley',9500,2300],['Moreno Valley',30500,11500],['March Field',26500,16800]];
export const labels={home:'Home',work:'Work',store:'Grocery',store2:'Store 2',plug:'Charger',other:'Regular stop'};
export const distance=(a,b)=>Math.hypot((a.x-b.x)*.000574,(a.y-b.y)*.000691);
export function zone(p){
  if(!p||!between(p.x,0,35999)||!between(p.y,0,22499))return null;
  const near=districts.map(([n,x,y])=>[n,distance(p,{x,y})]).sort((a,b)=>a[1]-b[1])[0];
  return {cell:Math.floor(p.y/750)*40+Math.floor(p.x/900),name:near[1]<2.1?near[0]:null};
}
export function day(ms){
  const d=new Date(ms);
  return [d.getFullYear(),d.getMonth()+1,d.getDate()].join('-');
}
export function freshGPS(f){
  return f&&between(f.age,0,8000)&&between(f.precision,0,40)&&finite(f.x)&&finite(f.y)&&finite(f.stamp)?f:null;
}
export function locate(f,places){
  if(!freshGPS(f))return null;
  const a=Object.keys(labels).filter(k=>places[k]).map(k=>[k,distance(f,places[k])*1609]).sort((a,b)=>a[1]-b[1]);
  return a.length&&a[0][1]<90&&(!a[1]||a[1][1]-a[0][1]>Math.max(35,f.precision))?a[0][0]:null;
}
// Live and simulated sources must agree. A UI mode, wheel speed alone or an
// assumed gear cannot authorize the animation, a visual game or a vehicle trip.
export function vehicle(r,elapsed=0){
  const c=r?.car,sim=r?.simulation===true;
  if(!c||c.link!=='ok'||!between(elapsed,0,1500)||!between(c.age_ms,0,1500-elapsed)||
    (sim?c.simulated!==true:c.values_assumed!==false||c.simulated===true))return null;
  const speed=between(c.speed_kph,0,300)?c.speed_kph:null;
  const gear=['P','R','N','D'].includes(c.gear)?c.gear:null;
  const read=(key,max)=>c[key+'_verified']===true&&between(c[key+'_age_ms'],0,10000-elapsed)&&
    between(c[key],0,max)?c[key]:null;
  return {gear,speed,parked:gear==='P'&&speed===0&&r.mode?.value==='parked',
    soc:c.soc_verified===true&&between(c.soc_age_ms,0,10000-elapsed)&&between(c.soc_pct,0,100)?c.soc_pct:null,
    odo:read('odometer_mi',1e7),energy:read('energy_kwh',1e8)};
}
export function consumption(soc,miles,profile){
  if(!between(miles,0,2000)||!between(soc,0,100)||!between(profile.capacity,1,250)||!between(profile.eff,.5,12))return null;
  return soc-100*miles/(profile.capacity*profile.eff);
}
export function median(a){
  const b=a.filter(finite).sort((x,y)=>x-y),m=b.length>>1;
  return !b.length?null:b.length%2?b[m]:(b[m-1]+b[m])/2;
}
export function profile(log,from,to){
  const samples=log.history.filter(t=>from&&to&&from!==to&&t.from===from&&t.to===to).slice(0,8);
  return {count:samples.length,eff:median(samples.map(t=>t.eff)),cost:median(samples.map(t=>t.cost)),minutes:median(samples.map(t=>t.minutes))};
}
export function empty(){
  return {v:1,points:0,awards:[],cells:[],visits:{},picks:[0,1],round:[],lastRound:null,
    history:[],active:null,dusk:false,blue:false,enabled:true,morning:'',config:{capacity:null,eff:3.5,reserve:18}};
}
const validChoice=x=>Number.isInteger(x)&&x>=0&&x<choices.length;
export function load(storage,key){
  try{
    const s=JSON.parse(storage.getItem(key));
    if(s?.v===1&&['awards','cells','picks','round','history'].every(k=>Array.isArray(s[k]))&&
      s.picks.length===2&&s.picks.every(validChoice)&&s.visits&&s.config&&finite(s.points)&&
      (!s.active||[s.active.cells,s.active.zones,s.active.hits].every(Array.isArray)))return s;
  }catch{}
  return empty();
}
export function clearMap(log){
  log.cells=[];log.visits={};
  if(log.active){log.active.cells=[];log.active.zones=[];log.active.trace=[];}
  for(const t of log.history){t.fresh=[];t.patches=[];t.trace=[];}
}
// Polls may repeat or disappear. A segment needs measured travel, and a
// stop must be observed continuously. The whole ledger is saved as one value.
export class Recorder{
  constructor(log){this.log=log;this.last=null;this.still=null;this.departure=null;}
  update({at,car,fix,place,forecast,seen}){
    const s=this.log;
    let t=s.active,dirty=false;
    if(t&&(at<t.at||at-t.last>30*60000)){s.active=t=null;dirty=true;this.still=null;}
    if(this.departure&&at-this.departure.at>300000)this.departure=null;
    const driving=car&&['D','R'].includes(car.gear)&&car.speed>=3;
    // Network-only tablets can omit speed. Require two independent,
    // plausible displacements beyond the reported accuracy radii.
    if(fix&&!finite(fix.speed)){
      const ref=this.motionFix;
      if(!ref||fix.stamp<ref.stamp||fix.stamp-ref.stamp>8000){
        this.motionFix=fix;this.movingHits=0;this.estimated=null;
      }else if(fix.stamp-ref.stamp>=1500){
        const dt=(fix.stamp-ref.stamp)/1000,m=distance(fix,ref)*1609;
        if(m>Math.max(12,fix.precision+ref.precision)&&m/dt<=65){
          this.movingHits++;this.estimated=this.movingHits>=2?m/dt:null;this.motionFix=fix;
        }else if(dt>=5){
          this.movingHits=0;this.estimated=m<=Math.max(9,Math.min(20,fix.precision))?0:null;this.motionFix=fix;
        }
      }
      fix={...fix,speed:this.estimated};
    }else if(fix)this.motionFix=null;
    const gpsMoving=fix&&between(fix.speed,2.2,75);
    if(!t&&(driving||(!car&&gpsMoving))){
      const a=this.departure;
      t=s.active={at,last:at,vehicle:!!driving,from:a?.place??place,first:a?.car??car,forecast:forecast??a?.forecast??null,
        miles:0,cells:[],zones:[],hits:[false,false],frames:0,gap:false};
      dirty=true;this.still=null;this.departure=null;
    }
    if(!t){
      if(car?.parked||(!car&&fix&&between(fix.speed,0,.5)))this.departure={at,place,car,forecast};
      this.last=null;return {dirty};
    }
    if(at-t.last>10000){t.gap=true;this.last=null;this.still=null;}
    if(at-t.last>=5000){dirty=true;t.last=at;}
    if(fix&&fix.stamp!==this.last?.stamp){
      const old=this.last;this.last=fix;
      if(old){
        const dt=(fix.stamp-old.stamp)/1000,leg=distance(fix,old);
        if(dt>0&&dt<=8&&leg*1609<=dt*75+15){
          if(leg>.003&&(driving||gpsMoving||fix.speed==null&&leg>.03))t.miles+=leg;
        }else t.gap=true;
      }
      const z=zone(fix);
      if(z&&s.enabled){
        t.trace??=[];
        if(t.trace.at(-1)!==z.cell&&t.trace.length<256){t.trace.push(z.cell);dirty=true;}
        if(!t.cells.includes(z.cell)){t.cells.push(z.cell);dirty=true;}
        if(z.name&&!t.zones.includes(z.name)){t.zones.push(z.name);dirty=true;}
      }
    }
    if(s.enabled&&seen&&(driving||gpsMoving)){
      const hits=t.hits.map((v,i)=>v||seen.includes(choices[s.picks[i]]));
      if(t.frames<3||hits.some((hit,i)=>hit!==t.hits[i]))dirty=true;
      t.frames=Math.min(3,t.frames+1);t.hits=hits;
    }
    if(car&&driving)t.vehicle=true;
    const stopped=car?.parked&&!gpsMoving||(!car&&!t.vehicle&&fix&&between(fix.speed,0,.5));
    if(!stopped){this.still=null;return {dirty};}
    if(!this.still||at-this.still.last>(car?3500:8000))this.still={at,last:at};
    this.still.last=at;
    if(at-this.still.at<(car?3000:150000))return {dirty};
    this.still=null;this.last=null;s.active=null;
    const delta=k=>finite(car?.[k])&&finite(t.first?.[k])?car[k]-t.first[k]:null;
    const od=delta('odo'),minutes=(at-t.at)/60000;
    const mi=between(od,0,minutes*3+.05)?od:t.miles;
    if(mi<.1||minutes<.25)return {dirty:true};
    const used=delta('energy'),cost=delta('soc');
    const trip={at,departure:t.at,from:t.from,to:place,mi,minutes,gap:t.gap,actual:car?.soc??null,forecast:t.forecast,
      cost:cost!==null&&cost<0?-cost:null,used:null,eff:null,award:0,patches:[],fresh:[]};
    if(mi===od&&used>0&&between(od/used,.5,12)){trip.eff=od/used;trip.used=used;}
    if(s.enabled){trip.trace=t.trace??[];trip.departure=t.at;}
    trip.baseline=profile(s,trip.from,trip.to).eff;
    if(s.enabled){
      const date=day(at);
      if(s.awards.filter(d=>d===date).length<2){trip.award=5;s.points+=5;s.awards=[date,...s.awards].slice(0,60);}
      trip.fresh=t.cells.filter(i=>!s.cells.includes(i));s.cells.push(...trip.fresh);
      for(const n of t.zones){
        s.visits[n]=(s.visits[n]||0)+1;
        if(s.visits[n]===5)trip.patches.push(n);
      }
      if(t.frames>=3){
        s.round.push(t.hits);
        if(s.round.length===5){
          const scores=[0,1].map(i=>s.round.filter(h=>h[i]).length);
          s.lastRound={scores,picks:s.picks.slice(),rows:s.round};s.round=[];
          if(scores[0]>scores[1])s.blue=true;
        }
      }
    }
    s.history=[trip,...s.history].slice(0,64);
    return {dirty:true,trip};
  }
}

export function detectColour(data){
  let blue=0,white=0,red=0;
  for(let i=0;i<data.length;i+=4){
    const [r,g,b]=[data[i],data[i+1],data[i+2]];
    blue+=b>80&&b>r*1.45&&b>g*1.14;
    white+=Math.min(r,g,b)>187&&Math.max(r,g,b)-Math.min(r,g,b)<36;
    red+=r>95&&r>b*1.5&&r>g*1.4;
  }
  const min=data.length/4*.45;
  return blue>min?'Blue':white>min?'White':red>min?'Red':null;
}

// Keep ordered coarse cells and departure windows, never street-level fixes.
function corridor(t){
  const result=[];
  for(const id of t.trace??[]){
    const x=Math.floor((id%40)/3),y=Math.floor(Math.floor(id/40)/3);
    const area=y*14+x;
    if(result.at(-1)!==area)result.push(area);
  }
  return result;
}
function overlap(a,b){
  if(!a.length||!b.length)return 0;
  const pool=new Set(a);
  return b.filter(x=>pool.has(x)).length/Math.max(a.length,b.length);
}
export function routine(log,from,to,now){
  if(!from||!to||to===from)return null;
  const date=new Date(now),m=date.getHours()*60+date.getMinutes();
  const weekday=d=>d.getDay()%6!==0;
  const elapsed=t=>new Date(t.departure??t.at-t.minutes*60000);
  const trips=log.history.filter(t=>t.from===from&&t.to===to&&!t.gap&&t.minutes>0&&t.at<=now);
  const same=trips.filter(t=>{
    const d=elapsed(t);
    const diff=Math.abs(m-(d.getHours()*60+d.getMinutes()));
    return weekday(date)===weekday(d)&&Math.min(diff,1440-diff)<=90;
  });
  const bucket=same.length>=2?same:trips;
  const tracks=bucket.filter(t=>t.trace?.length>=2);
  let common=null,repeat=1;
  for(const t of tracks){
    const a=corridor(t);
    const n=tracks.filter(other=>overlap(a,corridor(other))>=.7).length;
    if(n>repeat){repeat=n;common=t.trace;}
  }
  return {count:bucket.length,minutes:median(bucket.map(t=>t.minutes)),timed:same.length>=2,
    trace:common,repeat:common?repeat:0};
}
export function commute(log,place,places,at){
  const key=day(at)+'/'+place;
  if(!places[place]||log.prompts?.[place]===key)return null;
  const now=new Date(at),choices=new Map();
  for(const t of log.history){
    if(t.from!==place||!places[t.to]||!labels[t.to]||t.to===place||t.gap||
       !(t.minutes>0&&t.at<=at&&at-t.at<=90*86400000))continue;
    const start=new Date(t.departure??t.at-t.minutes*60000);
    const diff=Math.abs((now.getHours()-start.getHours())*60+now.getMinutes()-start.getMinutes());
    if(!finite(diff)||(start.getDay()%6===0)!==(now.getDay()%6===0)||Math.min(diff,1440-diff)>90)continue;
    if(!choices.has(t.to))choices.set(t.to,new Map());
    choices.get(t.to).set(day(start),t.minutes);
  }
  const ranked=[...choices].sort((a,b)=>b[1].size-a[1].size);
  const learned=ranked[0]?.[1].size>=2;
  if(learned&&ranked[1]?.[1].size===ranked[0][1].size)return null;
  const hour=now.getHours();
  const destination=learned?ranked[0][0]:place==='work'&&hour>=12?'home':
    place==='home'&&hour>=4&&hour<12?'work':null;
  if(!destination||!places[destination])return null;
  const reason=learned?'You made this trip around this time on '+ranked[0][1].size+
    ' days. Usually about '+Math.round(median([...ranked[0][1].values()]))+' minutes.':
    destination==='home'?'It is after noon and you are at work.':'It is morning and you are at home.';
  return {key,place,destination,learned,reason,text:destination==='home'?'Heading home?':
    destination==='work'?'Heading to work?':'Heading to '+labels[destination]+'?'};
}
