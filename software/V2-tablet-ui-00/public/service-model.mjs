// Advisory only. Engineering thresholds require installation-specific validation.
// No state here can suppress the original car's warnings.
const finite=Number.isFinite;
const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
const fresh=(t,now,limit)=>finite(t)&&finite(now)&&t<=now&&now-t<=limit;
export const corners=['FL','FR','RL','RR'];
const day=86400;
// Approximate gauge pressure at a common 20 C, only for comparing cold sessions.
// Use actual cold pressure for the placard comparison.
function normal(p,c,air){return (p+air)*293.15/(273.15+c)-air}
export function tireTrend(samples,{now,placard,corner,warning=false,air=14.7,maxAge=120}){
  if(warning===true)return {state:'VEHICLE WARNING',corner};
  const unknown={state:'UNKNOWN',corner};
  const a=samples.at(-1);
  if(!a||!corners.includes(corner)||!finite(placard)||placard<=0||!finite(air)||air<=0||
     !fresh(a.at,now,maxAge)||!a.sensor)return unknown;
  const valid=x=>x.positionVerified===true&&x.usable===true&&x.corner===corner&&x.sensor===a.sensor&&
      finite(x.psi)&&x.psi>=0&&x.psi<100&&finite(x.c)&&x.c>=-50&&x.c<=110&&finite(x.at);
  if(!valid(a))return unknown;
  const times=new Set(),rows=[];
  for(let i=samples.length-1;i>=0;i--){
    const r=samples[i];if(!valid(r))break;
    if(times.has(r.at))continue;
    if(rows.length&&rows.at(-1).at<r.at)return unknown;
    rows.push(r);times.add(r.at);
    if(r.reset)break;
  }
  rows.reverse();
  const norm=x=>normal(x.psi,x.c,air);
  const window=rows.filter(r=>fresh(r.at,a.at,120));
  const result={corner,psi:a.psi,belowColdTarget:a.cold===true?a.psi<placard:null};
  if(window.length>=3&&a.at-window[0].at>=10&&norm(window[0])-norm(a)>=3&&
    norm(window[0])>norm(window.at(-2))&&norm(window.at(-2))>norm(a))
    return {...result,state:'RAPID LOSS CANDIDATE'};
  if(a.psi<=placard*.8)return {...result,state:'LOW READING'};
  const days=new Map();
  for(const x of rows)if(x.cold===true&&fresh(x.at,now,30*day))days.set(Math.floor(x.at/day),x);
  const cold=[...days.values()],slopes=[];
  if(a.cold===true&&cold.length>=4&&a.at-cold[0].at>=3*day){
    for(let i=0;i<cold.length;i++)for(let j=i+1;j<cold.length;j++){
      const x=cold[i],y=cold[j];
      if(y.at-x.at>=.75*day)slopes.push((norm(y)-norm(x))*day/(y.at-x.at));
    }
    const slope=median(slopes);
    if(slope<=-.2&&norm(cold[0])-norm(a)>=1.0)
      return {...result,state:'DECLINING COLD TREND',psiPerDay:slope};
  }
  if(result.belowColdTarget)return {...result,state:'BELOW COLD TARGET'};
  if(a.cold===true&&a.psi-placard<=1)return {...result,state:'LITTLE COLD MARGIN'};
  return {...result,state:'MONITOR'};
}
export function tireSet(history,targets,now,warning=false){
  if(warning)return {state:'VEHICLE WARNING'};
  const tires=corners.map(c=>tireTrend(history[c]||[],{corner:c,now,placard:targets[c]}));
  if(tires.some(t=>t.state==='UNKNOWN')||new Set(corners.map(c=>history[c].at(-1).sensor)).size<4)
    return {state:'INCOMPLETE',tires};
  const cooled=corners.every(c=>{
    const a=history[c].at(-1),b=history[c].find(x=>x.at<=a.at-day&&fresh(x.at,now,30*day)&&
      x.cold===true&&x.usable&&x.positionVerified&&x.sensor===a.sensor&&x.corner===c);
    return b&&a.cold===true&&b.c-a.c>=5&&b.psi-a.psi>.5&&
      Math.abs(normal(b.psi,b.c,14.7)-normal(a.psi,a.c,14.7))<.8;
  });
  return {state:cooled?'COMMON COOLING POSSIBLE':'INDIVIDUAL TREND CHECK',tires};
}
// A comparison requires an independent vehicle power-state label, never just volts.
export function supply(samples,now,{warning=false,minimum,phase}={}){
  if(warning)return 'VEHICLE WARNING';
  if(!['rest','wake','ready','charging'].includes(phase)||!finite(minimum)||minimum<=0)return 'UNKNOWN';
  const last=samples.slice(-3);
  if(last.length<3||!last.every((x,i)=>x.phase===phase&&x.valid&&fresh(x.at,now,90)&&
     finite(x.v)&&x.v>0&&(!i||last[i-1].at<x.at)))return 'UNKNOWN';
  return last.every(x=>x.v<minimum)?'SUSTAINED LOW SUPPLY':'MONITOR';
}
export function traction(frames,now){
  const x=frames.at(-1);
  if(!x||!fresh(x.at,now,.5))return 'UNKNOWN';
  if(x.verifiedIntervention===true)return 'TRACTION INTERVENTION';
  const a=frames.slice(-3);
  if(a.length<3||!a.every((r,i)=>fresh(r.at,now,1)&&r.verified===true&&
    (!i||r.at>a[i-1].at)&&r.straight===true&&r.braking===false&&r.quality===true&&
    r.kph?.length===4&&r.kph.every(n=>finite(n)&&n>10)))return 'UNKNOWN';
  const outlier=a.map(r=>r.kph.map((v,i)=>Math.abs(v-median(r.kph))>Math.max(4,.12*median(r.kph))?i:-1));
  if(outlier[0].some((i,j)=>i!==-1&&outlier.every(o=>o[j]===i)))
    return finite(x.airC)&&fresh(x.airAt,now,60)&&x.airC<=3?'COLD + WHEEL SPEED MISMATCH':'WHEEL SPEED MISMATCH';
  return 'MONITOR';
}
// Predict a below-placard cold morning for a verified cold tire. No attempt to
// reproduce the vehicle's TPMS threshold or forecast from a warm tire.
export function coldMorning(r,{now,target,nextC,air=14.7}){
  if(!r?.cold||!r.usable||!r.positionVerified||!r.sensor||!corners.includes(r.corner)||
     !fresh(r.at,now,120)||![r.c,r.psi,target,nextC,air].every(finite)||
     r.c< -50||r.c>60||nextC< -50||nextC>60||target<=0||r.psi<=0||r.psi>=100||air<=0)
    return {state:'UNKNOWN'};
  const forecast=(r.psi+air)*(273.15+nextC)/(273.15+r.c)-air;
  return {state:forecast<target?'PREDICTED BELOW COLD TARGET':'MONITOR',forecast};
}
// Turn conservative, verified states into dry-run notices. OEM indications win.
export function notices({warnings=[],set,aux,slip,forecast=[]}){
  const messages=warnings.map(msg=>'Vehicle warning — '+msg);
  for(const t of set?.tires??[]){
    const prefix=t.corner+' • ';
    if(t.state==='RAPID LOSS CANDIDATE')messages.push(prefix+'Rapid pressure drop observed. Check the vehicle warning and tire.');
    else if(t.state==='DECLINING COLD TREND')messages.push(prefix+'Pressure has fallen across cold starts. Check for a slow leak.');
    else if(['BELOW COLD TARGET','LOW READING'].includes(t.state))messages.push(prefix+'Check pressure against the cold placard value.');
  }
  if(forecast.some(x=>x.state==='PREDICTED BELOW COLD TARGET'))messages.push('Colder weather may put a tire below its cold pressure target.');
  if(aux==='SUSTAINED LOW SUPPLY')messages.push('Auxiliary voltage is below the configured range. Check the supply.');
  if(slip==='COLD + WHEEL SPEED MISMATCH')messages.push('Cold conditions and uneven wheel speeds. Possible reduced traction.');
  if(slip==='TRACTION INTERVENTION')messages.push('Vehicle traction intervention reported.');
  return messages;
}
