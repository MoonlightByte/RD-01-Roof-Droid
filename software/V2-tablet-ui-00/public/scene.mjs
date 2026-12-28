// Recognition is descriptive only. No caller in the motion path consumes this state.
export const categories='person|bicycle|car|motorcycle|airplane|bus|train|truck|boat|traffic light|fire hydrant|stop sign|parking meter|bench|bird|cat|dog|horse|sheep|cow|elephant|bear|zebra|giraffe|backpack|umbrella|handbag|tie|suitcase|frisbee|skis|snowboard|sports ball|kite|baseball bat|baseball glove|skateboard|surfboard|tennis racket|bottle|wine glass|cup|fork|knife|spoon|bowl|banana|apple|sandwich|orange|broccoli|carrot|hot dog|pizza|donut|cake|chair|couch|potted plant|bed|dining table|toilet|tv|laptop|mouse|remote|keyboard|cell phone|microwave|oven|toaster|sink|refrigerator|book|clock|vase|scissors|teddy bear|hair drier|toothbrush'.split('|');
const allowed=new Set(categories);
const base=new Set(['person','bicycle','car','motorcycle','bus','truck']);
export const road=new Set([...base,'possible cyclist','train','traffic light','stop sign','dog','cat','horse','cow','sheep','skateboard']);
export const watched=new Set([...base,'possible cyclist','dog','cat','horse','bear']);
const alias=name=>name==='motorbike'?'motorcycle':name;
export const validName=name=>allowed.has(alias(name));
const priority=name=>name==='person'||name==='possible cyclist'?0:base.has(name)?1:road.has(name)?2:3;
export function filterScene(items,mode){
  return items.filter(o=>(validName(o.name)||o.name==='possible cyclist')&&(mode==='all'||road.has(o.name)))
    .sort((a,b)=>priority(a.name)-priority(b.name)||b.confidence-a.confidence).slice(0,20);
}

// One bounded window of class evidence. Multiple objects in one picture count as one hit.
export class Evidence {
  constructor(){this.clear();}
  clear(){this.frames=[];this.last=null;this.confirmed={};}
  update(frame,now){
    if(!frame?.inference_valid||!Number.isFinite(now)||!Number.isSafeInteger(frame.sequence)||
       !Number.isFinite(frame.published_mono_ms)||now-frame.published_mono_ms>1000||frame.published_mono_ms>now+100){
      this.clear();return {};
    }
    const at=frame.published_mono_ms,prev=this.last;
    if(prev&&(prev.source!==frame.source||at<prev.at||frame.sequence<prev.seq||at-prev.at>1000))this.clear();
    if(this.last?.seq===frame.sequence)return this.confirmed;
    this.last={at,source:frame.source,seq:frame.sequence};
    const counts={};
    for(const d of frame.detections.slice(0,20)){
      if(!validName(d.name)||base.has(alias(d.name))||!(d.confidence>=.65&&d.confidence<=1))continue;
      counts[d.name]=(counts[d.name]??0)+1;
    }
    this.frames.push({at,counts});
    this.frames=this.frames.filter(f=>at-f.at<=3000).slice(-10);
    this.confirmed={};
    for(const name of Object.keys(counts)){
      let hits=0;
      for(const f of this.frames)if(f.counts[name]&&++hits===3){this.confirmed[name]=counts[name];break;}
    }
    return this.confirmed;
  }
}

const articles={broccoli:"broccoli",scissors:'scissors',skis:'skis',apple:'an apple',orange:'an orange',airplane:'an airplane',elephant:'an elephant',umbrella:'an umbrella',oven:'an oven'};
export const singular=name=>articles[name]??'a '+name;
const plural=name=>({person:'people',bus:'buses',knife:'knives',mouse:'mice',sheep:'sheep',skis:'skis',scissors:'scissors',sports:'sports',sandwich:'sandwiches',couch:'couches',bear:'bears',broccoli:'broccoli'}[name]??name+'s');
export const spoken=name=>({'tv':'television','hair drier':'hair dryer'}[name]??name);
const phrases=new Map();
for(const n of categories){
  const label=spoken(n);
  for(const q of [singular(label),'the '+label,plural(label)])phrases.set(q,n);
}
for(const [q,n] of Object.entries({'my backpack':'backpack','my bag':'backpack','my phone':'cell phone','a phone':'cell phone','a bike':'bicycle','a bike rider':'possible cyclist','anyone':'person','anybody':'person','a pedestrian':'person'}))phrases.set(q,n);
function relative(o){
  const mid=o.box.x+o.box.w/2;
  return mid<.4?'on the left':mid>.6?'on the right':'near the center';
}
const stale='I don’t have a fresh camera view.';
export class SceneMemory {
  constructor(){this.reset();}
  reset(){this.evidence=new Evidence();this.items=[];this.events=[];this.present=new Map();this.at=null;this.seq=null;this.source=null;}
  update(r,legacy,build){
    const f=r.vision_v1,now=r.generated_mono_ms,age=r.camera?.frame_age_ms;
    if(r.status.camera.status!=='observing'||!Number.isFinite(age)||age<0||age>1000||!Number.isFinite(now)){
      this.reset();return [];
    }
    const at=f?.published_mono_ms??now-age;
    if(!Number.isFinite(at)||at>now||now-at>1000){this.reset();return [];}
    if(this.at!==null&&(this.source!==f?.source||at<this.at||at-this.at>1000||f?.sequence<this.seq))this.reset();
    if(this.at!==null&&(f?f.sequence===this.seq:at===this.at))return this.items;
    this.at=at;this.seq=f?.sequence;this.source=f?.source;
    let extra=[];
    if(f){
      const confirmed=r.scene_v1?.counts??this.evidence.update({...f,inference_valid:true},now);
      extra=build({...f,inference_valid:true},null,now,confirmed).filter(o=>validName(o.name)&&!base.has(alias(o.name)));
    }
    this.items=filterScene([...legacy,...extra],'all');
    const current=new Set(this.items.map(o=>o.name));
    for(const name of current){
      if(!this.present.has(name))this.events.push({name,at});
      this.present.set(name,at);
    }
    for(const [name,last] of this.present)if(!current.has(name)&&at-last>=1800){
      this.present.delete(name);this.events.push({name,at,left:true});
    }
    this.events=this.events.filter(e=>at-e.at<=30000).slice(-20);
    return this.items;
  }
  fresh(now){return this.at!==null&&now>=this.at&&now-this.at<=1000;}
  answer(command,now){
    const query=/^(?:do you see|can you see|where is) (.+)$/.exec(command);
    if(!query&&!['what changed','what did you see'].includes(command))return null;
    if(!this.fresh(now))return stale;
    if(query){
      const name=phrases.get(query[1]);
      if(!name)return 'I can’t identify that category.';
      const found=this.items.find(i=>i.name===name||(name==='person'&&i.name==='possible cyclist'));
      const what=singular(spoken(name));
      if(found)return 'I see '+what+' '+relative(found)+' in the picture.';
      const past=this.events.some(e=>e.name===name&&now-e.at<=30000);
      return past?'I saw '+what+' recently. I can’t confirm it now.':'I can’t confirm '+what+' in this view.';
    }
    const events=this.events.filter(e=>now-e.at<=30000).slice(-3);
    return events.map(e=>spoken(e.name)+' '+(e.left?'left view':'came into view')).join('. ')+(events.length?'.':'No recent changes confirmed.');
  }
  describe(r,now,original){
    if(!this.fresh(now))return stale;
    const names=[...new Set(this.items.map(o=>o.name))].slice(0,3);
    if(!names.length)return 'I can’t confirm any objects in this view.';
    const people=names.includes('person')||names.includes('possible cyclist');
    if(people&&r.status.camera.counts?.person){
      const counts={person:r.status.camera.counts.person};
      const first=original({...r,status:{...r.status,camera:{...r.status.camera,counts}}});
      const other=names.filter(n=>!['person','possible cyclist'].includes(n)).map(n=>singular(spoken(n)));
      return first+(other.length?' I also see '+other.join(' and ')+'.':'');
    }
    const parts=names.map(n=>{
      const count=this.items.filter(o=>o.name===n).length;
      return count>1?count+' '+plural(spoken(n)):singular(spoken(n));
    });
    return 'I see '+parts.join(' and ')+(names.length===1&&this.items.length===1?' '+relative(this.items[0])+' in the picture':'')+'.';
  }
}

export class Discoveries {
  constructor(storage){
    this.storage=storage;this.key='rd01.vision.collection.1';this.items=new Set();
    try{for(const n of JSON.parse(storage.getItem(this.key)??'[]'))if(allowed.has(n))this.items.add(n);}catch{}
  }
  save(){try{this.storage.setItem(this.key,JSON.stringify([...this.items]));}catch{}}
  add(boxes){
    const before=this.items.size;
    for(const b of boxes)for(const name of b.name==='possible cyclist'?['person','bicycle']:[b.name])
      if(allowed.has(name))this.items.add(name);
    if(before!==this.items.size)this.save();
  }
  clear(){this.items.clear();this.save();}
}
