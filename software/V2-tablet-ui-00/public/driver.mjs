// Tablet only. A proposed look never owns a motion lease. Raw packets,
// addresses, coordinates and camera frames are never written to this profile.
import {History,decide,signed} from './look-plan.mjs';
import {corners,coldMorning,tireSet,traction,notices,supply} from './service-model.mjs';
const num=Number.isFinite,cap=(a,v,n=80)=>{a.push(v);if(a.length>n)a.splice(0,a.length-n);};
const quant=(a,p=.5)=>a.length?[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*p)]:null;
const place=x=>['home','work','store','store2','plug','other'].includes(x)?x:null;
const band=t=>{const h=new Date(t).getHours();return h<5?'night':h<12?'morning':h<17?'day':h<22?'evening':'night';};

const day=t=>Math.floor(t/86400000);
const empty=()=>({events:[],style:[],visits:[],trips:[],windows:[],supply:[],pack:[],tires:{},brakes:[],orientation:{}});
const validAge=(v,k,max)=>num(v?.age?.[k])&&v.age[k]>=0&&v.age[k]<=max;
function sample(v,k,now){return v?.sample_ms?.[k]??now-(v?.age_ms??0);}
function history(profile){
  return new History([...profile.visits,...profile.windows]);
}
export class Driver {
  constructor(data={},learn=true){
    this.memory=empty();
    for(const k of ['events','style','visits','trips','windows','supply','pack','brakes'])
      if(Array.isArray(data?.[k]))this.memory[k]=data[k].filter(x=>x&&typeof x==='object').slice(-120);
    // A nose-in confirmation belongs only to the current parking session.
    this.memory.tires={...data?.tires};
    this.history=history(this.memory);this.learn=learn;this.changed=false;this.reset();
  }
  finish(reason,now=this.lastTime){
    if(!this.event)return;
    const {at,...event}=this.event;
    this.keep('events',{...event,reason,duration:Math.max(0,(now-at)/1000)},48);
    this.event=null;
  }
  reset(){
    this.finish('Link or session ended');
    this.last={};this.signal=null;this.depart=null;this.memory.orientation={};this.lastTime=null;
    this.reverse=null;this.trip=null;this.summary=null;this.wheels=[];this.prevSteer=null;this.focus=null;
    this.parkedAt=null;this.power=[];this.change=this.packDelta=this.lastEffort=this.health=null;this.lastPower=null;this.lastCharge=null;
    this.reaction=null;this.lastBrake=null;this.prediction=null;
  }
  keep(key,row,n){
    if(!this.learn)return;
    cap(this.memory[key],row,n);this.changed=true;
  }
  learned(row){
    if(!this.learn||!this.history.observe(row))return;
    this.keep(row.type==='departure'?'visits':'windows',row,120);
  }
  face(key,value){
    if(!this.learn||!place(key)||this.depart?.key!==key)return;
    this.depart.orientation=value?"nose-in":null;
    if(value)this.memory.orientation[key]='nose-in';else delete this.memory.orientation[key];
    this.changed=true;
  }
  orientation(key){return place(key)&&this.memory.orientation[key]==='nose-in'?'nose-in':null;}
  react(text,direction,t,priority=1){
    if(this.reaction?.until>t&&this.reaction.priority>priority)return;
    this.reaction={text,direction,until:t+1700,priority};
  }
  // Rolling reference per pilot and speed band. Compare against *earlier* samples.
  style(kph){
    const fast=kph>=55;
    const rows=this.memory.style.filter(r=>r.fast===fast);
    const select=k=>rows.map(r=>r[k]).filter(num);
    const torques=select('torque'),rates=select('rate'),leads=select('lead');
    const attempts=rows.filter(r=>typeof r.hit==='boolean');
    return {attempts:attempts.length,hits:attempts.filter(r=>r.hit).length,n:torques.length,typical:quant(torques),rate:quant(rates),
      torqueGate:torques.length>=12?Math.min(8,Math.max(.8,quant(torques,.85))):2,
      rateGate:rates.length>=12?Math.min(120,Math.max(8,quant(rates,.85))):10,
      lead:quant(leads),leads:leads.length,fast};
  }
  observe(v,now,wall,context={},cal={}){
    const sim=v?.simulated===true;
    if(!v||v.link!=='ok'||!num(now)||!num(wall)||this.lastTime!==null&&(now<this.lastTime||now-this.lastTime>5000)){
      this.reset();return {link:v?.link==='ok'?'stale':v?.link??'offline',alerts:[],decision:{action:'HOLD',why:'Vehicle feed unavailable'}};
    }
    this.lastTime=now;
    const fresh=(k,limit=1500)=>sim?num(v.age_ms)&&v.age_ms>=0&&v.age_ms<=limit:validAge(v,k,limit);
    const first=k=>{
      const stamp=sample(v,k,now);
      if(this.last[k]===stamp)return false;
      this.last[k]=stamp;return true;
    };
    const gear=fresh('gear')?v.gear:null;
    const speed=fresh('speed',6000)&&num(v.speed_kph)?v.speed_kph:null;
    const style=this.style(speed??0);
    const parked=gear==='P'&&speed===0;
    const danger=!!context.override||!!context.fault;
    const here=place(context.here),b=band(wall);
    if(!gear&&this.trip)this.trip.detour=true;
    if(!gear||gear==='N'||this.depart&&here!==this.depart.key&&(parked||here)){
      this.depart=null;this.memory.orientation={};
    }
    if(parked){
      if(this.parkedAt===null)this.parkedAt=now;
      if(here&&!this.depart&&!this.trip)this.depart={key:here,orientation:this.orientation(here),band:b,at:now};
      if(this.trip&&now-this.parkedAt>=2500){
        const t=this.trip;
        if(t.rolling&&wall>t.start+15000){
          const used=num(t.charge)&&num(t.endCharge)&&t.lastSoc>=now-45000?t.charge-t.endCharge:null;
          this.keep('trips',{from:t.detour?null:t.from,to:here,day:day(wall),band:t.band,minutes:(wall-t.start)/60000,
            air:t.air,charge:t.charge,used:used!==null&&used>=0&&used<=100?used:null,low:t.low,high:t.high,peaks:t.peaks},32);
          this.summary={used:used!==null&&used>=0&&used<=100?used:null,low:t.low,high:t.high,peaks:t.peaks};
          this.react('Trip summary','park',now,1);
        }
        this.trip=null;
      }
    }else this.parkedAt=null;
    const rolling=num(speed)&&speed>=2;
    const confirmedR=gear==='R'&&(sim?v.reverse!==false:fresh('reverse')&&v.reverse===true);
    if(fresh('soc',45000)&&num(v.soc_pct))this.lastCharge={v:v.soc_pct,at:now-(v.age?.soc??v.age_ms??0)};
    if(confirmedR||gear==='D'){
      if(!this.trip)this.summary=null;
      if(!this.trip)this.trip={from:this.depart?.key??null,band:b,start:wall,air:v.air_c,
        charge:this.lastCharge&&now-this.lastCharge.at<=45000?this.lastCharge.v:null,rolling:false,peaks:0};
      if(rolling)this.trip.rolling=true;
      if(context.detour)this.trip.detour=true;
      if(this.depart){
        const d=this.depart;
        if((!d.uncertain||confirmedR)&&!this.trip.rolling&&d.orientation&&now-d.at<900000&&now-d.at>=1000)
          this.learned({id:'start'+wall,day:day(wall),type:'departure',key:JSON.stringify([d.key,d.orientation,d.band]),
            outcome:confirmedR?'rear':'forward',verified:true,seconds:0});
        this.depart=null;this.memory.orientation={};
      }
    }
    if(gear==='R'&&!confirmedR&&this.depart)this.depart.uncertain=true;
    if(gear!=='P'&&gear!=='R')this.memory.orientation={};
    if(!fresh('volts',45000)||!num(v.adapter_v))this.lastPower=null;
    if(!fresh('soc',45000)||!num(v.soc_pct))this.lastCharge=null;
    if(this.trip&&this.lastCharge){
      if(this.trip.charge==null&&now-this.lastCharge.at<=45000&&wall-this.trip.start<45000)this.trip.charge=this.lastCharge.v;
      this.trip.endCharge=this.lastCharge.v;this.trip.lastSoc=this.lastCharge.at;
    }
    if(confirmedR&&!this.reverse){
      this.reverse={start:sim?now:Math.max(sample(v,'gear',now),sample(v,'reverse',now)),id:'reverse'+wall};
      this.react('Reverse detected','rear',now,3);
    }
    if(!confirmedR&&this.reverse){
      const r=this.reverse;
      const end=sim?now:sample(v,gear==='R'?'reverse':'gear',now);
      if(gear&&(gear!=='R'||fresh('reverse')&&v.reverse===false)&&end>r.last&&end-r.last<=1200&&r.last>r.start)
        this.learned({id:r.id,day:day(wall),type:'window',key:'reverse',outcome:'reverse',verified:true,
          seconds:(end+r.last-2*r.start)/2000,uncertainty:(end-r.last)/2000});
      this.reverse=null;
    }
    if(this.reverse)this.reverse.last=sim?now:Math.min(sample(v,'gear',now),sample(v,'reverse',now));
    const stalk=fresh('stalk')?v.indicator:null;
    const side=stalk==='left'?-1:stalk==='right'?1:0;
    const indicating=gear==='D'&&side&&!v.hazards&&v.reverse!==true;
    const observed=sim?now:sample(v,'stalk',now);
    if(!indicating){
      const old=this.signal;
      if(gear==='D'&&stalk==='off'&&old?.tap&&!old.crossed&&old.speed>=55&&
          observed>old.last&&observed-old.last<=1200&&old.last>old.at){
        this.learned({id:'tap'+wall,type:'window',key:'lane',outcome:'lane',verified:true,
          seconds:(observed+old.last-2*old.at)/2000,uncertainty:(observed-old.last)/2000,day:day(wall)});
      }
      this.signal=null;
    }
    else if(this.signal?.side!==side){
      const last=this.prevSteer;
      this.signal={side,at:observed,tap:v.tap!==false,speed,
        baseline:last&&now-last.at<1200&&Math.abs(last.deg)<10?last.at:null};
      this.react(stalk==='left'?'Left signal':'Right signal',stalk,now,2);
    }
    const sig=this.signal;
    if(sig){
      sig.last=observed;
      if(sig.speed===null&&now-sig.at<=1200)sig.speed=speed;
    }
    const torque=fresh('torque',1500)&&num(v.torque_nm)?Math.abs(v.torque_nm):null;
    const angle=fresh('angle',1500)&&num(v.steering_deg)?v.steering_deg:null;
    const rate=angle!==null&&num(v.steering_rate)?v.steering_rate:null;
    if(this.prediction&&(now-this.prediction.at>1500||!sig||sig.side!==this.prediction.side))this.prediction=null;
    if(torque!==null&&first('torque')&&num(speed)&&gear==='D'){
      if(sig&&torque>style.torqueGate&&sample(v,'torque',now)>=sig.at){
        if(!sig.crossed&&!sig.evaluated&&!this.prediction){
          sig.evaluated=true;
          this.prediction={at:sample(v,'torque',now),side:sig.side};
          this.react('Steering input',stalk,now,2);
        }
      }
      this.keep('style',{fast:style.fast,torque},120);
    }
    if(angle!==null&&first('angle')){
      const at=sample(v,'angle',now);
      if(num(rate)&&num(speed)&&gear==='D')this.keep('style',{fast:style.fast,rate:Math.abs(rate)},120);
      if(this.prediction&&at>this.prediction.at&&at-this.prediction.at<=1500&&num(rate)){
        const hit=-side*rate>=10;
        this.keep('style',{fast:style.fast,hit},120);
        this.prediction=null;
      }
      if(sig&&at>=sig.at){
        if(Math.abs(angle)<10)sig.baseline=at;
        if(-side*angle>=10&&!sig.crossed){
          sig.crossed=true;
          const prior=sig.baseline;
          if(num(prior)&&prior>=sig.at&&at>prior&&at-prior<=1200&&num(sig.speed)){
            const kind=sig.speed<1?'stopped':'rolling',lead=(at+prior-2*sig.at)/2000;
            this.learned({id:'turn'+wall,type:'window',key:kind,outcome:kind,verified:true,
              seconds:lead,uncertainty:(at-prior)/2000,day:day(wall)});
            this.keep('style',{fast:sig.speed>=55,lead},120);
          }
        }
      }
      this.prevSteer={at,deg:angle};
    }
    if(gear==='D'&&num(rate)&&Math.abs(rate)>style.rateGate&&torque!==null&&torque>style.torqueGate&&
      (this.lastEffort===null||now-this.lastEffort>4000)){
      this.lastEffort=now;if(this.trip)this.trip.peaks++;
      this.react('Steering change',sig?stalk:'focus',now,2);
    }
    if(fresh('pressure')&&num(v.circuit_bar)&&first('pressure')){
      if(v.circuit_bar>8&&this.lastBrake!==null&&this.lastBrake<=8)this.react('Brake input','focus',now,2);
      this.lastBrake=v.circuit_bar;
    }
    const kind=confirmedR?'reverse':sig?(sig.speed===null?'lane':sig.speed<1?'stopped':
      sig.crossed||(!sig.tap&&sig.speed<55)?'rolling':'lane'):'departure';
    const motive=confirmedR?'reverse':sig?kind+'_'+side:null;
    const pose=context.pose??{};
    const pre=parked&&context.departure===true&&!!here;
    const f={kind,day:day(wall),gear,side,reverse:confirmedR,parked,indicating:!!sig,
      place:here,band:b,orientation:this.orientation(here),departure:pre,
      elapsed:(now-(sig?.at??this.reverse?.start??now))/1000,
      fresh:!!(confirmedR||sig||pre),conflict:!!v.hazards||gear==='D'&&v.reverse===true,
      enabled:true,override:danger,fault:!!context.fault,heading:pose.heading,rate:pose.rate,
      referenced:pose.referenced,feedbackValid:pose.valid,headAge:pose.age,hfov:cal.hfov??66};
    const decision=decide(this.history,f);
    // Compare the requested direction with later fresh feedback. A frame that
    // predates the current pose cannot establish a view after movement.
    const intent=motive??(pre&&decision.action==='PREPOSITION'?'departure':null);
    if(!intent||danger||this.focus?.intent!==intent)this.focus=null;
    if(!this.focus&&intent&&num(decision.bearing))
      this.focus={intent,start:now,bearing:decision.bearing,inside:decision.view.inside};
    if(this.focus){
      const focus=this.focus;
      if(!pose.valid||!pose.referenced||!num(pose.age)||pose.age>.35||
         !num(pose.heading)||Math.abs(signed(pose.heading-focus.bearing))>f.hfov/2-5){
        focus.ready=null;focus.observed=null;
      }else{
        focus.ready??=now;
        if(num(context.frameAge)&&context.frameAge>=0&&context.frameAge<=500&&now-context.frameAge>focus.ready)
          focus.observed??=(now-focus.start)/1000;
      }
    }
    // Store one bounded summary per episode. A missed observation does not
    // imply that anything was present on the road.
    if(this.event&&(!intent||danger||this.event.intent!==intent)){
      const why=context.fault?'Controller fault':danger?'Preview inhibited':!gear?'Gear unavailable':
        !intent&&gear==='D'&&!stalk?'Signal unavailable':!intent?'Cue ended':'Cue changed';
      this.finish(why,now);
    }
    if(intent&&!danger){
      this.event??={intent,at:now,day:day(wall),kind:intent==='departure'?'departure':kind,
        target:null,first:null,inside:null,observed:null,why:decision.why};
      if(this.event.target===null&&num(decision.target)){
        Object.assign(this.event,{target:decision.target,first:decision.view.edge,
          inside:decision.view.inside,why:decision.why});
      }
      if(num(this.focus?.observed))this.event.observed??=this.focus.observed;
    }
    const alerts=this.service(v,now,wall,cal,fresh,first,parked);
    if(danger||this.reaction?.until<=now)this.reaction=null;
    const chargeAge=this.lastCharge?now-this.lastCharge.at:null;
    const charge=num(chargeAge)&&chargeAge>=0&&chargeAge<=45000?this.lastCharge.v:null;
    const estimate=to=>parked&&!context.detour?this.route(here,to,b,charge,v.air_c):null;
    const route=estimate(place(context.destination));

    return {link:'ok',gear,speed,style,torque,rate,angle,kind:motive?kind:null,decision,parked,here,route,
      observed:this.focus?.observed??null,expect:this.prediction?stalk:null,reaction:this.reaction,alerts,volts:this.lastPower&&now-this.lastPower.at<=45000?this.lastPower.v:null,
      charge,chargeAge,home:estimate('home'),
      trip:this.memory.trips.at(-1),phase:confirmedR?'Reverse':sig?stalk+' '+kind:parked?'Parked':'Listening'};
  }
  changeReport(){
    const t=this.memory.trips.at(-1);
    if(!t?.from||!t.to||!num(t.used))return null;
    const prior=this.memory.trips.slice(0,-1).reverse().find(p=>p.from===t.from&&p.to===t.to&&p.band===t.band&&
      num(p.used)&&num(p.air)&&num(t.air)&&Math.abs(t.air-p.air)<=6);
    if(!prior)return null;
    const delta=t.used-prior.used;
    return Math.abs(delta)<.1?'Charge use matched your previous trip.':
      'This trip used '+Math.abs(delta).toFixed(1)+' percentage points '+(delta>0?'more':'less')+' charge than your previous similar trip.';
  }
  route(from,to,b,charge,air){
    if(!from||!to||from===to||!num(charge)||!num(air))return null;
    const trips=this.memory.trips.filter(t=>t.from===from&&t.to===to&&t.band===b&&num(t.used)&&num(t.air)&&Math.abs(t.air-air)<=6&&num(t.charge)&&Math.abs(t.charge-charge)<=15);
    if(trips.length<3||new Set(trips.map(t=>t.day)).size<3)return null;
    const values=trips.slice(-10).map(t=>charge-t.used);
    return {count:values.length,low:Math.max(0,Math.floor(Math.min(...values))),high:Math.max(0,Math.ceil(Math.max(...values)))};
  }
  service(v,now,wall,cal,fresh,first,parked){
    const sec=wall/1000,age=k=>sec-(v.age?.[k]??v.age_ms??0)/1000;
    const phase=v.power_verified===true?v.power_phase:null;
    const news=[];
    // Compare only adapter readings in the same observed drive state. This
    // does not estimate remaining auxiliary-battery capacity.
    if(this.trip&&fresh('volts',45000)&&wall-this.trip.start>=(v.age?.volts??v.age_ms??0)&&
       num(v.adapter_v)&&this.last.volts!==sample(v,'volts',now)){
      if(now-this.trip.lastVolt>45000)this.trip.lowCount=0;
      this.trip.lastVolt=sample(v,'volts',now);
      const mins=this.memory.trips.filter(t=>num(t.low)&&t.band===this.trip.band);
      if(new Set(mins.map(r=>r.day)).size>=3){
        const prior=quant(mins.map(r=>r.low));
        this.trip.lowCount=v.adapter_v<prior-.6?(this.trip.lowCount??0)+1:0;
        if(this.trip.lowCount>=3)this.trip.supplyChange=true;
      }
    }
    if(this.trip?.supplyChange&&fresh('volts',45000)&&num(v.adapter_v))news.push('Adapter voltage is below the usual trip range. Check the supply.');
    if(fresh('volts',45000)&&num(v.adapter_v)&&first('volts')){
      this.lastPower={at:now-(v.age?.volts??v.age_ms??0),v:v.adapter_v};
      if(this.trip&&wall-this.trip.start>=(v.age?.volts??0)){
        this.trip.low=Math.min(this.trip.low??Infinity,v.adapter_v);
        this.trip.high=Math.max(this.trip.high??-Infinity,v.adapter_v);
      }
      const s={at:age('volts'),v:v.adapter_v,valid:true,phase};
      cap(this.power,s,3);
      if(phase)this.keep('supply',s,60);
    }
    const aux=supply(this.power,sec,{phase,minimum:cal.minimum});
    if(parked&&fresh('pads',90000)&&v.pad_contacts&&first('pads')){
      const value=v.pad_contacts.join('');
      if(this.memory.brakes.length&&this.memory.brakes.at(-1).value!==value)
        this.change='Brake contact changed. Check the vehicle display.';
      this.keep('brakes',{day:day(wall),value},16);
    }
    if(parked&&this.change)news.push(this.change);
    if(parked&&fresh('doors',20000)&&v.open?.length)news.push('Open · '+v.open.join(', '));
    if(parked&&v.plug_verified===true&&v.connected===true&&v.charging===false&&
       v.scheduled===false&&v.full===false&&fresh('charger',20000))
      news.push('Connected. Charging has not started.');
    if(parked&&num(v.cell_spread_mv)&&num(v.battery_c)&&num(v.soc_pct)&&
       fresh('pack',60000)&&fresh('soc',45000)&&fresh('cells',60000)&&first('cells')){
      const matches=this.memory.pack.filter(r=>Math.abs(r.c-v.battery_c)<=3&&Math.abs(r.soc-v.soc_pct)<=5&&day(wall)>r.day);
      if(new Set(matches.map(r=>r.day)).size>=3)this.packDelta=v.cell_spread_mv-quant(matches.map(r=>r.spread));
      else this.packDelta=null;
      this.keep('pack',{day:day(wall),soc:v.soc_pct,c:v.battery_c,spread:v.cell_spread_mv},32);
    }
    // Numeric position codes alone do not establish sensor identity or a cold tire.
    const positions=[1,2,3,4].map(i=>v['tire'+i]);
    const verified=v.positions===true&&positions.every((t,i)=>t?.verified===true&&t.sensor&&
      corners.includes(t.corner)&&fresh('tire'+(i+1),90000)&&num(t.bar)&&num(t.c))&&
      new Set(positions.map(t=>t.corner)).size===4&&new Set(positions.map(t=>t.sensor)).size===4;
    if(verified&&this.learn)positions.forEach((t,i)=>{
      const k='tire'+(i+1);
      if(!first(k))return;
      const rows=this.memory.tires[t.corner]??=[];
      cap(rows,{at:age(k),corner:t.corner,sensor:t.sensor,c:t.c,psi:t.bar*14.50377,
        cold:t.cold===true,usable:true,positionVerified:true},64);
      this.changed=true;
    });
    const set=tireSet(verified&&this.learn?this.memory.tires:{},cal.targets??{},sec);
    const forecast=set.state==='INCOMPLETE'?[]:corners.map(c=>coldMorning(this.memory.tires[c].at(-1),
      {target:cal.targets[c],now:sec,nextC:cal.nextC}));
    if(fresh('wheels',500)&&first('wheels'))cap(this.wheels,{
      at:age('wheels'),verified:v.wheels_verified===true,quality:v.quality===true,kph:v.wheel_kph,
      straight:fresh('angle',500)&&Math.abs(v.steering_deg)<4,braking:v.braking,
      verifiedIntervention:v.intervention_verified===true,airAt:age('air'),airC:v.air_c},3);
    const slip=traction(this.wheels,sec);
    this.health={aux,slip,set,positions:verified?positions:null,delta:parked&&fresh('cells',60000)?this.packDelta:null};
    return [...notices({set,aux,forecast,slip}),...news];
  }
}
