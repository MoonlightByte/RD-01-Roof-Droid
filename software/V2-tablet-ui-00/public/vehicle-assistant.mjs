// Local presentation intents only. No motion, vehicle commands or storage actions.
export const sections=['overview','live','power','service','pilot','sight','recap','check','adapter'];
const phrases={
  overview:['show vehicle','open vehicle','show car','show diagnostics','show vehicle diagnostics','show vehicle overview','vehicle diagnostics'],
  live:['show telemetry','show live data','show steering','show speed','show vehicle telemetry'],
  power:['show power','show battery','show batteries','show battery levels','show voltage','show drive battery'],
  service:['show service','show tires','show tire pressure','show tire pressures','show doors','show brakes'],
  pilot:['show driver','show driver profile','show driving habits','show my driving'],
  sight:['show sightline','show sight line','show sightlines','show camera view plan','show camera coverage','show reverse view plan'],
  recap:['show debrief','show trip report','show last drive','show driving events'],
  adapter:['show adapter','show car link','show vehicle connection'],
  check:['morning report','system check','run system check','run a system check','run diagnostics','run startup','show startup','start diagnostics','check systems','run vehicle diagnostics'],
  next:['next page','next screen'],previous:['previous page','previous screen'],
  bridge:['back to bridge','return to bridge','close diagnostics','skip startup','skip check','dismiss check'],
  issue:['show me','show the problem','show me the problem','show the warning'],
  report:['read the results','read the report','read this page','what needs attention'],
  trips:['show trips','show efficiency','show saved places']
};
const lookup=new Map(Object.entries(phrases).flatMap(([id,list])=>list.map(x=>[x,id])));
export function intent(text,current,issue){
  let id=lookup.get(text)??lookup.get(text.replace(/^show me (?:the )?/,'show '));
  if(!id)return null;
  if(id==='issue')id=issue?issueView(issue):'overview';
  if(id==='next'||id==='previous'){
    if(!sections.includes(current))return null;
    id=sections[(sections.indexOf(current)+(id==='next'?1:-1)+sections.length)%sections.length];
  }
  if(['close diagnostics','skip startup','skip check','dismiss check'].includes(text)&&!current)return null;
  return {id,part:/doors/.test(text)?'doors':/brakes/.test(text)?'brakes':'tires',
    rear:text==='show reverse view plan',trip:text==='show efficiency'?'energy':text==='show saved places'?'settings':'summary'};
}
export function issueView(s){
  return /supply|charge|voltage|battery|pack|cell/i.test(s)?'power':'service';
}
export const scanMs=5400;
const finite=Number.isFinite;
const age=n=>finite(n)?Math.round(n)+' ms':'Waiting';
export function diagnosticRows({online,latency,controller:c,picture,frameAge,gpsAge,car,state:s}){
  const ready=online&&finite(c?.age_ms)&&c.age_ms>=0&&c.age_ms+latency<=350;
  const fault=online&&c?.faults?.length>0;
  const hasView=online&&picture&&finite(frameAge)&&frameAge>=0&&frameAge<=1500;
  const hasGps=finite(gpsAge)&&gpsAge>=0&&gpsAge<=5000;
  const gear=online&&s.link==='ok'&&s.gear;
  const verified=car.values_assumed===false&&!car.simulated;
  const row=(name,value,ok,bad=false)=>({name,value,status:bad?'fault':ok?'ready':'wait'});
  const home=ready&&c.sensors_valid&&c.reference_valid;
  const issue=online&&s.alerts?.[0];
  return [
    row('Pi link',online?age(latency):'Offline',online),
    row('Pico controller',fault?'Fault reported':ready?age(c.age_ms+latency):'Waiting',ready,fault),
    row('Head reference',home?'Referenced':'Unverified',home),
    row('Camera',hasView?age(frameAge):'No fresh image',hasView),
    row('Location',hasGps?(gpsAge/1000).toFixed(1)+' s old':'No fix',hasGps),
    row('Vehicle link',gear?(verified?'Gear ':'Provisional · ')+gear:car.paused?'Released':'Unavailable',!!gear&&verified),
    row('Drive battery',online&&finite(s.charge)?s.charge.toFixed(1)+'%':'Unavailable',online&&finite(s.charge)),
    row('Adapter supply',online&&finite(s.volts)?s.volts.toFixed(1)+' V':'Unavailable',online&&finite(s.volts)),
    row('Service',issue?'Check alert':online&&s.wheels?'Wheels mapped':'Tires unverified',online&&s.wheels,!!issue)
  ];
}
export function summary(rows,issue){
  const ready=rows.filter(r=>r.status==='ready').length;
  if(rows[1].status==='fault')return 'Controller fault reported. Open Droid Health.';
  if(issue&&rows[0].status==='ready')return issue;
  if(rows[0].status!=='ready')return 'Waiting for the droid. Station readings are offline.';
  const waiting=rows.filter(r=>r.status!=='ready').map(r=>r.name==='Service'?'tire positions':r.name.toLowerCase());
  if(!waiting.length)return 'All nine checks are reporting.';
  return ready+' of 9 checks reporting. '+(waiting.length<=2?'Unverified '+waiting.join(' and ')+'.':'Some readings are unavailable.');
}

// Visual continuity only. Never fill a missing telemetry field, event or command.
// Coast a near-steady wheel after an isolated late angle sample. The number
// disappears normally, the graphic is marked estimated and expires in 400 ms.
export class WheelDisplay {
  reset(){this.sample=null;this.missing=null;}
  record(car,state,now){
    const age=car?.age?.angle;
    if(!Number.isFinite(now)||state?.link!=='ok'||!['D','R'].includes(state.gear)||
       !Number.isFinite(car?.age?.gear)||car.age.gear<0||car.age.gear>1500||
       state.gear==='R'&&car.reverse!==true||state.gear==='D'&&car.reverse===true){
      this.reset();return;
    }
    if(this.sample?.gear!==state.gear||now<this.sample.at)this.reset();
    if(Number.isFinite(state.angle)){
      this.reset();
      if(Number.isFinite(age)&&age>=0&&age<=1500&&Number.isFinite(state.rate)&&Math.abs(state.rate)<=5)
        this.sample={gear:state.gear,angle:state.angle,rate:state.rate,at:now-age};
    }else if(this.sample){
      this.missing??=now;
      if(this.read(now)===null)this.reset();
    }
  }
  read(now){
    const s=this.sample;
    if(!s||!Number.isFinite(now)||!Number.isFinite(this.missing)||now<this.missing||
        now-this.missing>400||now-s.at>1900)return null;
    return s.angle+s.rate*(now-this.missing)/1000;
  }
}
