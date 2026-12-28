// Single-tablet link. Bytes are application payload, not radio throughput.
// Never infer clearance or motion permission from camera or link measurements.
export function decideProfile(level, good, stats, ctx) {
  const {age,decode,replaced,received,fps,expected,restarts}=stats;
  const hot=ctx.temperature>=75;
  const urgent=ctx.moving||ctx.reverse||ctx.people||ctx.speed>=10;
  const crowded=restarts>0||age>220||decode>65||
    (received>6&&replaced/received>.18)||(received>0&&fps<expected*.68);
  // A single replaced JPEG in a two-second window should not pin a recovered
  // link at a reduced rate. Keep the old immediate backoff on real overload.
  const clear=age<145&&decode<45&&fps>=expected*.85&&!restarts&&replaced<=received*.05;
  good=clear?good+1:0;
  if(crowded){level=Math.min(4,level+1);good=0;}
  else if(good>=3){level=Math.max(0,level-1);good=0;}
  // Try camera compression before reducing frame rate when the encoder supports it.
  // A stock camera cannot change quality at runtime, so pace the link directly.
  const rates=ctx.dynamic?[20,20,20,15,10]:[20,15,12,10,8];
  const quality=ctx.dynamic?[50,42,34,34,34][level]:0;
  // An idle standalone desk has no vehicle inputs or active tracking.
  // People in view should not keep its small preview at full rate.
  const quiet=ctx.thumbnail&&((ctx.parked&&!urgent)||
    (ctx.deskIdle&&!ctx.moving&&!ctx.reverse&&!(ctx.speed>0)));
  const cap=hot?12:quiet?10:20;
  return {level,good,quality:quality&&(ctx.people||ctx.reverse)?Math.max(quality,42):quality,
    rate:Math.min(cap,rates[level]),reason:hot?'warm Pi':quiet?'parked preview':level?'link limited':urgent?'priority':'normal'};
}

const p90=list=>list.length?list.sort((a,b)=>a-b)[Math.ceil(list.length*.9)-1]:0;
export class LinkStats {
  constructor(now){this.profile={level:0,good:0,rate:20,quality:0,reason:'normal'};this.reset(now);}
  fullView(now){
    // A page change should release the thumbnail cap immediately. Never
    // promote a warm Pi or a link that backed off under real load.
    if(this.profile.reason!=='parked preview'||this.profile.level!==0)return;
    this.profile={...this.profile,reason:'normal',rate:20,good:0};
    this.reset(now);
  }
  reset(now){
    this.start=now;this.bytes=0;this.frames=0;this.received=0;this.replaced=0;
    this.intervals=[];this.publication=null;this.gaps=0;this.stale=0;this.restarts=0;this.ages=[];this.decodes=[];
    this.renders=[];this.queueWait=[];this.untimed=0;this.nativePosts=false;
  }
  surfaceBatch(values,posted){
    const count=(values.length-12)/5;
    if(!Number.isInteger(count)||count<0||count>32||count>posted)throw Error('Invalid surface timings');
    this.nativePosts=true;this.untimed+=posted-count;
    for(let i=12;i<values.length;i+=5){
      if(values[i]>=0)this.intervals.push(values[i]);
      this.ages.push(values[i+1]);this.decodes.push(values[i+2]);
      this.renders.push(values[i+3]);this.queueWait.push(values[i+4]);
    }
    if(!count&&posted){this.ages.push(values[7]);this.decodes.push(values[8]);}
  }
  displayed(now){
    if(this.lastFrame!=null)this.intervals.push(now-this.lastFrame);
    this.lastFrame=now;this.frames++;
  }
  timing(header){
    if(!header||!/^\d+\/\d+\/\d+$/.test(header))return;
    const [sequence,published,sent]=header.split('/').map(Number);
    if(sent===this.lastSend||sent<published)return;
    this.lastSend=sent;
    this.publication={sequence,published,sent,piMs:sent-published};
  }
  packet(size,seq){
    this.bytes+=size;this.received++;
    const gap=(seq-this.sequence)>>>0;
    // A camera restart can reset the counter. Sequence gaps include deliberate pacing.
    if(gap>1&&gap<10000)this.gaps+=gap-1;
    this.sequence=seq;
  }
  sample(now,ctx){
    const ms=now-this.start;if(ms<2000)return null;
    // UI polling and native post windows have different boundaries. Report the
    // measured post cadence only for complete batches. Keep elapsed-time FPS
    // for adaptation so a final stall still causes backoff.
    const span=this.nativePosts&&!this.untimed?this.intervals.reduce((sum,t)=>sum+t,0):0;
    const postFps=span>0&&this.intervals.length>=2?1000*this.intervals.length/span:null;
    const stats={postFps,windowMs:ms,mbps:this.bytes*.008/ms,fps:1000*this.frames/ms,received:this.received,inputFps:1000*this.received/ms,
      age:p90(this.ages),decode:p90(this.decodes),replaced:this.replaced,stale:this.stale,
      gaps:this.gaps,restarts:this.restarts,expected:this.profile.rate,
      intervalP90Ms:this.intervals.length?p90(this.intervals):null,
      intervalCount:this.intervals.length,longestIntervalMs:this.intervals.length?Math.max(...this.intervals):null,
      renderP90Ms:this.renders.length?p90(this.renders):null,
      queueWaitP90Ms:this.queueWait.length?p90(this.queueWait):null,
      untimedPosts:this.untimed,publication:this.publication};
    if(ctx.enabled)this.profile=decideProfile(this.profile.level,this.profile.good,stats,ctx);
    else this.profile={level:0,good:0,rate:20,quality:0,reason:'fixed'};
    this.reset(now);return stats;
  }
}

// A decode in flight is never followed by a FIFO of stale frames.
// Reading the network runs independently so later arrivals replace the waiting JPEG.
export function latestJPEG({decode,display,expired,stats,onError}){
  let busy=false,waiting=null,closed=false;
  async function run(item){
    busy=true;
    try{
      while(item&&!closed){
        if(!expired(item)){
          const start=performance.now();
          const image=await decode(item);
          try{
            if(!closed){
              stats.decodes.push(performance.now()-start);
              if(!expired(item))display(image,item);else stats.stale++;
            }
          }finally{image.close();}
        }else stats.stale++;
        item=waiting;waiting=null;
      }
    }catch(e){if(!closed)onError(e);}
    finally{busy=false;}
  }
  return {push(item){
    if(closed)return;
    if(!busy)void run(item);
    else{if(waiting)stats.replaced++;waiting=item;}
  },close(){closed=true;waiting=null;}};
}

// JPEG sequence numbers and camera inference IDs have independent origins.
// Compare Pi monotonic timestamps with modular arithmetic for the 32-bit wire clock.
export function overlaySkew(sent,published){
  return Number.isFinite(sent)&&Number.isFinite(published)?(sent-published)|0:null;
}

// Keep one representative window per minute in memory for long desk runs.
// App CPU excludes WebView renderer processes. Battery current is net, not system power.
export class RunHistory {
  rows=[]; next=0; previous=null; period=null;
  record(now,sample,read){
    // An isolated two-second sample can miss a stall in the middle of a
    // minute. Retain maxima and totals for all reported windows, in constant space.
    const period=this.period??={windows:0,reportedMs:0,stale:0,replaced:0,restarts:0,
      untimedPosts:0,longestIntervalMs:null,peakRttMs:null};
    period.windows++;
    period.reportedMs+=sample.windowMs??0;
    for(const key of ['stale','replaced','restarts','untimedPosts'])period[key]+=sample[key]??0;
    if(Number.isFinite(sample.longestIntervalMs))
      period.longestIntervalMs=Math.max(period.longestIntervalMs??0,sample.longestIntervalMs);
    if(Number.isFinite(sample.stationRttMs))
      period.peakRttMs=Math.max(period.peakRttMs??0,sample.stationRttMs);
    if(now<this.next)return;
    this.period=null;
    this.next=now+60000;
    let tablet=null;
    try{
      const [at,cpu,native,java,percent,current,charging,thermal,saver]=JSON.parse(read());
      if([at,cpu,native,java,percent,current,thermal].every(Number.isFinite)){
        const old=this.previous;
        this.previous={at,cpu};
        tablet={appCpuPercentOfOneCore:old&&at>old.at&&cpu>=old.cpu?100*(cpu-old.cpu)/(at-old.at):null,
          nativeHeapBytes:native,javaHeapBytes:java,batteryPercent:percent>=0&&percent<=100?percent:null,
          netBatteryMa:current===-2147483648?null:current/1000,charging,thermalStatus:thermal<0?null:thermal,saver};
      }
    }catch{}
    this.rows.push({...sample,tablet,period});
    if(this.rows.length>540)this.rows.shift();
  }
}
