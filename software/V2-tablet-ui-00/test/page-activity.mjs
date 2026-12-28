// Counts what the Co-pilot page changes and how often it repaints, on a PC, with no tablet.
//   node page-activity.mjs PUBLIC_DIR [--seconds 20] [--people] [--page bridge] [--browser PATH]
//   Trials that change nothing in the page's files, to see where repaints come from:
//     --same-text   writing a text that is already there is ignored
//     --still       the browser reports "reduce motion", which stops the page's own idle animation
//   Older partners: --old-app (a tablet app that cannot draw boxes), --old-droid (a droid with no pushed results)
// It serves the page from PUBLIC_DIR with a stand-in station and a stand-in for the tablet's
// native layer (as the other agent's test/bridge-surface.py does), opens it in a headless
// Chromium (Edge or Chrome) and reports, over the measuring window:
//   repaints a second   frames the browser produced (each is a full-screen software repaint
//                       on the onn 8 with Android 16)
//   writes a second     changes to the visible page, by element
// No network beyond 127.0.0.1, no device, no credentials.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs';
import {join,extname} from 'node:path';
import {tmpdir} from 'node:os';

const args=process.argv.slice(2),option=(name,fallback)=>{const at=args.indexOf('--'+name);return at<0?fallback:args[at+1];};
const publicDir=args[0],seconds=Number(option('seconds',20)),people=args.includes('--people'),goto=option('page','bridge');
const browser=option('browser',['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync));
if(!publicDir||!browser)throw Error('Usage: node page-activity.mjs PUBLIC_DIR [--seconds N] [--people] [--page NAME] [--browser PATH]');

const TYPES={'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.bin':'application/octet-stream'};
const CSP="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'";
const start=performance.now(),mono=()=>Math.floor(performance.now()-start)+500000;
let polls=0,camera=0;
// A parked droid, homed, quiet. The figures that really move on the droid move here too:
// ages, uptime, the Pi's temperature and load, the camera result counter.
function report(vision){
  const now=mono();polls++;camera=Math.floor(now/200);
  const person={name:'person',confidence:.9,x:.30+.02*Math.sin(now/700),y:.2,w:.18,h:.6};
  const controller={schema:2,state:'READY',reference_valid:true,sensors_valid:true,yaw_deg:12.5,faults:[],hall_ready:true,hall_active:false,
    reference_warning:false,lamp_enabled:false,onchip_temperature:false,last_command_seq:4,sequence:polls,
    boot:'1234abcd',age_ms:8+now%37,uptime_ms:now,temperature_valid:true,temperature_c:24+.1*Math.floor(now/20000%5)};
  const status={schema:2,generated_mono_ms:now,read_only:true,control:null,controller,alerts:[],rejected_camera_packets:0,
    camera:{status:'observing',age_ms:20+now%180,counts:people?{person:1}:{},field_of_view:''}};
  return {schema:1,simulation:false,generated_mono_ms:now,companion:{mode:'desk',available:true,active:false,state:'quiet'},mode:{value:'parked',source:'pilot',set_mono_ms:500000},status,
    head_position:{fresh:true,commissioning:false,basis:'vehicle',anchor:'reference',yaw_deg:12.5,step_count:0,hall_passes:1},motor:null,
    ...(vision?{vision_v1:{sequence:camera,published_mono_ms:camera*200-60,detections:people?[person]:[]}}:
      {observations:people?[{name:'person',confidence:.9,box:{x:person.x,y:.2,w:.18,h:.6},bearing_deg:10,age_ms:20}]:[]}),
    camera:{fov_deg:66,fov_assumed:true,width:1280,height:720,frame_age_ms:20+now%180},controller_link:null,
    host:{cpu_temp_c:58.5+.5*Math.sin(now/9000),load_1m:1.2+.1*Math.sin(now/5000),cores:4,memory_used_mb:210+Math.floor(now/30000)%3,memory_total_mb:416,uptime_s:Math.round(now/1000)},
    car:{fitted:false,link:'not_set_up',found:[]},auto:true,sentry:null,sleep_watch:null,events:[{wall_ms:Date.now()-60000,mono_ms:440000,text:'Station service started'}]};
}
const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://x').pathname;
  const json=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(req.method!=='GET')return json(403,{error:'read only'});
  if(path==='/api/info')return json(200,{demo:false,simulation:false,read_only:true,protocol:'RV2',generation:'v2',snapshot_hz:25,video:'avc-units-v1',avc_continuous:true,avc_units:true,adaptive:false,dynamic_quality:false,avc_trial:false,revision:'test'});
  if(path==='/api/station'){res.setHeader('X-RD01-Frame',[Math.floor(mono()/50),mono()-6,mono()-1].join('/'));return json(200,report(req.headers['x-rd01-vision']==='boxes-v1'));}
  if(path.startsWith('/api/')){res.writeHead(503);return res.end();}
  const name=path==='/'||path==='/station'?'index.html':path.slice(1);
  if(name.includes('/')||name.includes('..')||!existsSync(join(publicDir,name))){res.writeHead(404);return res.end();}
  let data=readFileSync(join(publicDir,name));
  if(name==='index.html')data=Buffer.from(data.toString('utf8').replace('<html lang="en">','<html lang="en" data-copilot="test">'));
  res.writeHead(200,{'Content-Type':TYPES[extname(name)]??'application/octet-stream','Cache-Control':'no-store','Content-Security-Policy':CSP});res.end(data);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;

// The tablet's native layer, standing in: 20 pictures a second posted, the page told so when it asks.
const NATIVE=`(()=>{const t0=performance.now();let last=0,piAt=0,piWas=0;
 window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(){},cancelReply(){}};
 window.RD01Documents={saveFrame(){},videoCodec:()=>"avc",softwareScreen:()=>true,pairedVideo:()=>true,stopVideo(){},videoPreference:()=>'',rememberVideo(){},cockpitReady(){},
  latestVideoSent(){return Math.round(piWas+performance.now()-piAt-25)},colourSample:()=>null,performanceSample:()=>null,
  ${args.includes('--old-app')?'':`bridgeBoxes(labels){return ${!args.includes('--old-droid')}},stopBoxes(){},`}
  bridgeVideo(x,y,w,h,pi){piWas=pi;piAt=performance.now();const n=Math.floor((performance.now()-t0)/50);const out=[n,(performance.now()-t0)%50|0,n,n,64000*n,0,0,25,6,5,1,pi-25];
   for(let i=Math.max(last+1,n-31);i<=n;i++)out.push(50,25,6,5,0);last=n;return JSON.stringify(out)}};})();`;
const WATCH=`(()=>{window.__activity={writes:{},unseen:{},total:0,hidden:0};
 const key=n=>{for(let e=n.nodeType===1?n:n.parentElement;e;e=e.parentElement)if(e.id)return '#'+e.id;return n.nodeName.toLowerCase()};
 new MutationObserver(list=>{for(const m of list){const e=m.target.nodeType===1?m.target:m.target.parentElement;
   const k=key(m.target)+(m.type==='attributes'?' @'+m.attributeName:m.type==='characterData'?' text':' children');
   if(e?.closest?.('[hidden]')){__activity.hidden++;__activity.unseen[k]=(__activity.unseen[k]??0)+1;continue}
   __activity.writes[k]=(__activity.writes[k]??0)+1;__activity.total++}})
  .observe(document.documentElement,{attributes:true,childList:true,characterData:true,subtree:true});})()`;

const profile=mkdtempSync(join(tmpdir(),'rd01-page-'));
const child=spawn(browser,['--headless=new','--remote-debugging-pipe','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',
  '--disable-extensions','--disable-background-networking','--mute-audio','--window-size=1280,800','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
let id=0,buffer='';const waiting=new Map(),listeners=[];
child.stdio[4].on('data',chunk=>{buffer+=chunk.toString('utf8');for(let at;(at=buffer.indexOf('\0'))>=0;){
  const m=JSON.parse(buffer.slice(0,at));buffer=buffer.slice(at+1);
  if(m.id&&waiting.has(m.id)){const [ok,no]=waiting.get(m.id);waiting.delete(m.id);m.error?no(Error(m.error.message)):ok(m.result);}
  else for(const l of listeners)l(m);}});
const send=(method,params={},sessionId)=>new Promise((ok,no)=>{waiting.set(++id,[ok,no]);child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let frames=0,errors=[];
try{
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const page=(method,params)=>send(method,params,sessionId);
  listeners.push(m=>{if(m.sessionId!==sessionId)return;
    if(m.method==='Page.screencastFrame'){frames++;void page('Page.screencastFrameAck',{sessionId:m.params.sessionId}).catch(()=>{});}
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);});
  await page('Page.enable');await page('Runtime.enable');await page('Performance.enable');
  const metrics=async()=>Object.fromEntries((await page('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  await page('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await page('Page.addScriptToEvaluateOnNewDocument',{source:NATIVE});
  if(args.includes('--same-text'))await page('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const d=Object.getOwnPropertyDescriptor(Node.prototype,'textContent');
    Object.defineProperty(Node.prototype,'textContent',{...d,set(v){const c=this.firstChild;if(c&&c===this.lastChild&&c.nodeType===3&&c.data===String(v??''))return;d.set.call(this,v)}})})()`});
  if(args.includes('--still'))await page('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await page('Page.navigate',{url:origin+'/station#token='+'lab'.repeat(12)});
  const evaluate=async expression=>(await page('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
  await pause(4000);
  if(goto!=='bridge')await evaluate(`document.querySelector('.tabs [data-page="${goto}"]').click()`);
  await pause(8000);                                   // settle: start-up notes, first samples
  const state=await evaluate(`({native:document.documentElement.classList.contains('native-video'),software:document.documentElement.classList.contains('software-screen'),
    page:[...document.querySelectorAll('.page')].filter(p=>!p.hidden).map(p=>p.id).join(','),fps:document.getElementById('camera-fps')?.textContent})`);
  await evaluate(WATCH);
  await page('Page.startScreencast',{format:'jpeg',quality:5,everyNthFrame:1});
  await pause(500);frames=0;const from=performance.now(),polls0=polls,m0=await metrics();
  await pause(seconds*1000);
  const m1=await metrics(),elapsed=(performance.now()-from)/1000,shown=frames,activity=await evaluate('__activity');
  const work=Object.fromEntries([['script_ms','ScriptDuration'],['style_ms','RecalcStyleDuration'],['layout_ms','LayoutDuration'],['all_tasks_ms','TaskDuration']]
    .map(([k,n])=>[k+'_a_second',Math.round((m1[n]-m0[n])/elapsed*10000)/10]));
  await page('Page.stopScreencast');
  const rate=n=>Math.round(n/elapsed*100)/100;
  if(args.includes('--brief')){console.log(JSON.stringify({trial:args.filter(a=>a.startsWith('--')&&!['--seconds','--brief','--page','--browser'].includes(a)).join(' ')||'as is',
    reports_a_second:rate(polls-polls0),repaints_a_second:rate(shown),writes_a_second:rate(activity.total),hidden_writes_a_second:rate(activity.hidden),...work,errors:errors.length}));}
  else console.log(JSON.stringify({seconds:Math.round(elapsed*10)/10,people,state,reports_a_second:rate(polls-polls0),repaints_a_second:rate(shown),...work,
    writes_a_second:rate(activity.total),writes_in_hidden_pages_a_second:rate(activity.hidden),
    by_element:Object.fromEntries(Object.entries(activity.writes).sort((a,b)=>b[1]-a[1]).map(([k,v])=>[k,rate(v)])),
    hidden_by_element:Object.fromEntries(Object.entries(activity.unseen).sort((a,b)=>b[1]-a[1]).slice(0,40).map(([k,v])=>[k,rate(v)])),errors},null,1));
}finally{
  child.kill();server.close();server.closeAllConnections();
  await pause(600);try{rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch{/* the browser may still hold a file */}
}
