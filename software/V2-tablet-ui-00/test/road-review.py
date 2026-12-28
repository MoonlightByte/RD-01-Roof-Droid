"""Build an offline local review. Embed only relative times and virtual traces."""
import csv
import json
import sys
from pathlib import Path

folder = Path(sys.argv[1])
scenarios = {}
for key in ('PM275', 'Loss', 'Hold', 'MovingLoss', 'Freeze', 'PM', 'AM275', 'AM'):
    data = json.loads((folder / key / 'replay.json').read_text())
    with (folder / key / 'trace.csv').open(newline='') as f:
        rows = csv.reader(f)
        next(rows)
        data['trace'] = [[int(t), cue, float(goal), float(yaw), float(rate), int(ready)]
                         for t, gear, cue, goal, yaw, rate, ready, speech in rows]
    scenarios[key] = data

page = r"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RD01 • On the way home</title>
<style>
*{box-sizing:border-box}body{background:radial-gradient(ellipse at top right,#0a2636,#06121d 54%);color:#ebf5f7;margin:auto;max-width:1120px;padding:24px;font:16px/1.46 system-ui,sans-serif;min-height:100vh}
header,.bar,.tools{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{border-bottom:1px solid #294451;padding-bottom:14px;color:#8fc8d5}small,header,b,button{font:600 13px/1.5 ui-monospace,Consolas,monospace;letter-spacing:1px}small{color:#94b7c6;display:block}
em{color:#ffbe62;font-style:normal}strong{color:#69e1d6}h1{font-size:clamp(24px,4vw,37px);letter-spacing:-1px;line-height:1.15;margin:22px 0 8px}
p{color:#afc7d2;margin:0 0 16px;max-width:86ch}select,button{color:#e6f3f6;border:1px solid #427284;background:#0c2534;border-radius:7px;padding:11px;cursor:pointer;max-width:100%;font-size:15px}button:hover,button:focus-visible{border-color:#74dcd4}button#play{background:#70e2d5;border:0;color:#062129;min-width:98px}
.panel{border:1px solid #294b5e;border-radius:12px;background:#091b28e6;margin-top:16px;padding:18px}.grid{display:grid;grid-template-columns:245px 1fr;gap:24px;align-items:center}
svg{display:block;width:100%;font:12px ui-monospace,monospace;fill:#99becd}.plot{min-width:0}#dial{max-width:245px;margin:auto}input{width:100%;accent-color:#6adad0;cursor:pointer}
#now,#angle{font-size:22px;font-variant-numeric:tabular-nums}.stats{display:grid;grid-template-columns:repeat(4,1fr);border-bottom:1px solid #274657;padding:0 0 12px;margin-bottom:12px;gap:12px}.stats strong{display:block;font-size:25px}.tools{justify-content:flex-start}
#signals{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}#signals button{font:14px system-ui;padding:7px 10px}#explain{margin-top:14px;margin-bottom:0;color:#d8e8f0}
a{color:#78dad5}#readout{min-height:42px;margin:10px 0 0;color:#ecbd77}footer{margin:16px 0;font-size:14px}summary{cursor:pointer;color:#a8d4e2;margin-bottom:10px}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:7px;border-bottom:1px solid #274657;text-align:left}
@media(max-width:760px){body{padding:12px}.grid{grid-template-columns:1fr;gap:3px}.panel{padding:12px}#dial{max-width:175px}.stats{grid-template-columns:1fr 1fr}.tools select{width:100%}#plot{min-height:100px}table{font-size:13px}}
</style>
<header><strong>RD01 &nbsp; / &nbsp; VEHICLE LAB</strong> <span>RECORDED INPUT &nbsp; · &nbsp; <em>SIMULATED HEAD &amp; VISION</em></span></header>
<h1>Can the camera get there in time?</h1>
<p>Play the two drives through the virtual controller. Scrub the trace or pick a signal to inspect how much of the turn the camera could have covered.</p>
<div class="tools">
<select id="run" aria-label="Test run">
<option value="PM275">Drive home · 275 ms</option><option value="Loss">OBD dropout · return immediately</option><option value="Hold">Same dropout · hold position</option>
<option value="MovingLoss">OBD dropout during pan · brake and hold</option><option value="Freeze">Frozen camera · 4 seconds</option>
<option value="PM">Drive home · 100 ms</option><option value="AM275">Morning · 275 ms</option><option value="AM">Morning · 100 ms</option>
</select><select id="window" aria-label="Signal window"></select>
</div>
<section class="panel">
<div class="stats" id="stats"></div>
<div class="grid">
<div><svg viewBox="-120 -120 240 240" id="dial" role="img" aria-label="Modelled camera field viewed from above">
<g text-anchor="middle"><text y="-107">FRONT</text><text y="115">REAR</text><text x="-110" y="4">L</text><text x="110" y="4">R</text></g>
<g fill="none" stroke="#31576a"><circle r="97"/><circle r="68"/><circle r="39"/><path d="M-97 0H97M0-97V97"/></g>
<g id="cone"><path fill="#42d6d42c" stroke="#5cbfc7" d="M0 0L-52.8 -81.4A97 97 0 0 1 52.8 -81.4Z"/><path fill="#72e5dc44" d="M0 0L-45.5 -85.65A97 97 0 0 1 45.5 -85.65Z"/><path d="M0 0V-97" stroke="#74e4d7" stroke-width="2"/></g>
<g id="aim"><path fill="#ffbe62" d="M-5 -97L5 -97L0 -87Z"/></g><circle r="8" fill="#73e7d4" stroke="#072131" stroke-width="3"/></svg>
<div style="text-align:center"><strong id="angle"></strong> <small id="rate"></small></div></div>
<div class="plot">
<div class="bar"><small>YAW FROM FRONT &nbsp; <strong>● SIMULATED</strong> &nbsp; <em>┄ TARGET</em></small><span id="now"></span></div>
<svg id="plot" viewBox="0 0 720 175" aria-label="Absolute head angle over time"></svg>
<input id="scrub" type="range" min="0" value="0" aria-label="Scrub time">
<div class="bar"><button id="play">PLAY</button><small id="cue"></small><small id="state"></small></div>
<p id="readout" aria-live="polite"></p>
</div></div>
<div id="signals"></div><p id="explain"></p></section>
<section class="panel"><details open><summary>How the four baseline runs compare</summary>
<table><thead><tr><th>Drive / interval</th><th>Reads</th><th>Fresh windows</th><th>Settled</th><th>Test alerts</th></tr></thead><tbody id="summary"></tbody></table></details>
<footer>Windows require simultaneous fresh readings. A single maneuver may produce several windows. Morning data lacks request times. The 275 ms interval models a 250 ms poll plus 25 ms transport. Neither interval measures actual tablet latency.</footer></section>
<footer>Motion 09 model · 18°/s maximum · assumed 66° camera field with 5° margins. Synthetic people test the alert decision. The original recordings contain vehicle telemetry only. No live controls or radio connections here.</footer>
<footer><a href="Simulated/11-visual-alert.png">See the simulated tablet alert</a> &nbsp; · &nbsp; <a id="csv">Download this trace</a> &nbsp; · &nbsp; <a href="VEHICLE-031.md">Engineering notes</a></footer>
<script>
const runs=DATA_HERE, el=id=>document.getElementById(id),fmt=t=>(t/1000).toFixed(2)+' s', time=t=>Math.floor(t/60000)+'m '+((t/1000)%60).toFixed(1)+'s';
let data,windows,w,trace,begin,end,timer,events;
function load(){
  data=runs[el('run').value];
  windows=data.approaches.filter((a,i)=>!i||a.input!=='rear'||!data.outage);
  el('window').replaceChildren(...windows.map((a,i)=>new Option(time(a.start)+'  ·  '+(a.input==='rear'?'Reverse':a.input+' signal'),i)));
  el('csv').href=el('run').value+'/trace.csv';draw();
}
function stop(){clearInterval(timer);timer=null;el('play').textContent='PLAY'}
function draw(){
  stop();w=windows[+el('window').value];
  const rear=w.input==='rear', last=rear&&data.outage?data.approaches[1]:w;
  const base=runs.PM275.approaches[0], gap=data.outage||data.freeze;
  begin=w.start;end=last.end+(rear?11500:2200);
  trace=data.trace.filter(r=>r[0]>=begin&&r[0]<=end);
  const alerts=data.alerts.filter(a=>a.at>=begin&&a.at<last.end);
  const metrics=[['INPUT',rear?'Reverse':w.input.toUpperCase()],['WINDOW SPAN',fmt(last.end-begin)],['PEAK YAW',Math.max(...trace.filter(r=>r[0]<last.end).map(r=>Math.abs(r[3]))).toFixed(1)+'°'],['TEST ALERTS',alerts.length]];
  el('stats').innerHTML=metrics.map(([a,b])=>'<div><small>'+a+'</small><strong>'+b+'</strong></div>').join('');
  events=[['Input',begin],['Aim',w.request],...(rear?[['Speed > 0',base.speed],['Wheels > 0',base.wheels],['In view',w.inside||last.inside]]:[]),['Settled',w.settled||last.settled],
    ...(gap?[['Feed lost',gap.start],['Feed resumes',gap.end]]:[]),...alerts.map(a=>['Test alert',a.at]),['Input ends',last.end]].filter(p=>p[1]>=begin&&p[1]<=end).sort((a,b)=>a[1]-b[1]);
  el('signals').replaceChildren(...events.map(([label,t])=>{let b=document.createElement('button');b.textContent=label+' +'+fmt(t-begin);b.onclick=()=>{stop();seek(t)};return b}));
  const x=t=>48+(t-begin)/(end-begin)*652,top=rear?180:Math.max(20,...trace.map(r=>Math.abs(r[4])),...trace.map(r=>Math.abs(r[2]))),y=a=>144-Math.abs(a)*128/top;
  let svg='';
  for(const a of [0,top/2,top])svg+='<path d="M48 '+y(a)+'H700" stroke="#294657"/><text x="5" y="'+(y(a)+4)+'">'+a+'°</text>';
  for(let i=0;i<=4;i++)svg+='<text text-anchor="middle" x="'+(48+i*163)+'" y="166">'+((end-begin)*i/4000).toFixed(1)+'s</text>';
  if(rear)svg+='<rect x="48" y="16" width="652" height="'+(y(152)-16)+'" fill="#51dbce21"/>';
  if(gap&&rear)svg+='<rect x="'+x(gap.start)+'" width="'+(x(gap.end)-x(gap.start))+'" y="16" height="128" fill="#e784553d"/>';
  for(const [name,t] of events)if(['Speed > 0','Test alert','Input ends'].includes(name))svg+='<path d="M'+x(t)+' 12V144" stroke="'+(name==='Test alert'?'#d0a4ff':'#9fb3c1')+'" stroke-dasharray="3 4"/>';
  for(let j of [2,3])svg+='<path d="'+trace.map((r,i)=>(!i?'M'+x(r[0])+' '+y(r[j]):j===2?'H'+x(r[0])+'V'+y(r[j]):'L'+x(r[0])+' '+y(r[j]))).join(' ')+'" fill="none" stroke="'+(j===2?'#ffbe62':'#6be0d5')+'" stroke-width="2.4" stroke-dasharray="'+(j===2?'6 4':'none')+'"/>';
  el('plot').innerHTML=svg+'<path id="cursor" d="M0 5V148" stroke="white" stroke-width="1.5"/>';
  el('scrub').max=trace.length-1;
  let text=last.settled?'The virtual head settled with '+fmt(last.end-last.settled)+' of fresh input left.':'This signal disappeared before the virtual head could settle on a useful angle.';
  if(rear&&w.inside&&!gap)text+=' The rear bearing entered the shaded part of the field '+fmt(w.inside-base.speed)+' after the first nonzero speed report. Speed samples do not tell us the exact instant the car moved.';
  if(gap&&rear)text=({Loss:'Returning immediately moved the head about 59° away from the rear and forced a second pan. Compare the same loss with position hold.',Hold:'The fixture retained its rear angle through 13 missing replies. The alert cleared and needed fresh evidence before it could speak again.',MovingLoss:'The simulated head braked near 69° when the readings failed. Fresh gear and reverse readings let it resume. The speed and wheel markers come from the original drive.',Freeze:'The simulated camera stopped publishing for four seconds. The head settled during the freeze. The first test alert waited for new frames.'})[el('run').value];
  el('explain').textContent=text;
  seek(rear?(gap?gap.start+1700:base.speed):w.start+(last.end-w.start)*.65);
}
function seek(t){let i=trace.findIndex(r=>r[0]>=t);show(i<0?trace.length-1:i)}
function show(i){
  const [t,input,goal,yaw,v,ready]=trace[i];el('scrub').value=i;
  el('cone').setAttribute('transform','rotate('+yaw+')');el('aim').setAttribute('transform','rotate('+goal+')');
  el('cursor').setAttribute('transform','translate('+(48+(t-begin)/(end-begin)*652)+' 0)');
  el('now').textContent='+'+fmt(t-begin);el('angle').textContent=Math.abs(yaw).toFixed(1)+'°';
  el('rate').textContent=v.toFixed(1)+'°/s';el('cue').textContent=input?input.toUpperCase()+' INPUT':'NO FRESH CUE';
  el('state').textContent=ready?'AT REST':'TURNING';
  const a=data.alerts.find(a=>input===a.input&&a.at<=t&&t-a.at<1300);
  el('readout').textContent=a?'Test speech · “'+a.said+'”':data.freeze&&t>=data.freeze.start&&t<data.freeze.end?'Camera stopped publishing':data.outage&&t>=data.outage.start&&t<data.outage.end?'Injected gap in vehicle replies':ready?'Controller ready':'Virtual controller following its ramp';
}
el('scrub').oninput=e=>{stop();show(+e.target.value)};
el('play').onclick=()=>{if(timer)return stop();let i=+el('scrub').value;if(i>=trace.length-1)i=0;show(i);el('play').textContent='PAUSE';
 const origin=performance.now()-trace[i][0];timer=setInterval(()=>{const t=performance.now()-origin;while(i+1<trace.length&&trace[i+1][0]<=t)i++;show(i);if(i>=trace.length-1)stop()},60)};
el('run').onchange=load;el('window').onchange=draw;
for(const key of ['PM275','PM','AM275','AM']){const d=runs[key],row=el('summary').insertRow();for(const v of [(d.timed?'Home':'Morning')+' · '+d.period+' ms',d.reads,d.approaches.length,d.approaches.filter(a=>a.settled).length,d.alerts.length])row.insertCell().textContent=v}
load();
</script></html>"""
payload = json.dumps(scenarios, separators=(',', ':'), allow_nan=False).replace('<', r'\u003c')
(folder / 'Replay.html').write_text(page.replace('DATA_HERE', payload), encoding='utf-8')
