// Remembers where this car usually turns, as metres driven since the previous
// turn. No coordinates, clock times or place names. A trip runs from leaving
// Park to the next Park. Distance comes from adding up speed, which drifts, so
// only short hops between turns are predicted.
const near=(a,b)=>Math.abs(a-b)<=30+.06*Math.max(a,b);
const LEAD_S=5,MAX_GAP=1500,TRIPS=40,MIN_AGREE=5;
export class RouteMemory{
  constructor({trips=[],save=()=>{}}={}){
    const ok=t=>Array.isArray(t)&&t.length<=400&&t.every(x=>['left','right'].includes(x?.side)&&Number.isFinite(x.gap)&&x.gap>=0);
    this.trips=(Array.isArray(trips)?trips:[]).filter(ok).slice(-TRIPS);this.save=save;this.reset();
  }
  reset(){this.active=false;this.m=0;this.anchor=0;this.turns=[];this.at=null;this.kph=null;this.fired=-1;}
  start(){this.reset();this.active=true;}
  end(){
    if(this.active&&this.turns.length){
      this.trips=[...this.trips,this.turns].slice(-TRIPS);
      try{this.save(this.trips);}catch{}
    }
    this.reset();
  }
  speed(kph,at){
    if(!this.active)return;
    if(this.at!==null&&at>this.at&&at-this.at<=8000)this.m+=(kph+this.kph)/2/3.6*(at-this.at)/1000;
    this.at=at;this.kph=kph;
  }
  turned(side){
    if(!this.active||this.turns.length>=400)return;
    this.turns.push({side,gap:Math.round(this.m-this.anchor)});this.anchor=this.m;
  }
  /** The side to look at now, once per expected turn, or null. */
  next(){
    if(!this.active||this.kph===null||this.kph>=55)return null;
    const n=this.turns.length;
    if(this.fired===n)return null;
    const like=this.trips.filter(t=>t.length>n&&this.turns.every((x,i)=>x.side===t[i].side&&near(x.gap,t[i].gap)));
    if(like.length<MIN_AGREE)return null;
    const gaps=like.map(t=>t[n].gap).sort((a,b)=>a-b),gap=gaps[gaps.length>>1];
    const side=like.find(t=>t[n].gap===gap)[n].side;
    const agree=like.filter(t=>t[n].side===side&&near(t[n].gap,gap)).length;
    if(gap>MAX_GAP||agree<MIN_AGREE||agree<.8*like.length)return null;
    const d=this.m-this.anchor,lead=Math.max(20,Math.min(80,this.kph/3.6*LEAD_S));
    if(d<gap-lead||d>gap+30+.06*gap)return null;
    this.fired=n;return side;
  }
}
