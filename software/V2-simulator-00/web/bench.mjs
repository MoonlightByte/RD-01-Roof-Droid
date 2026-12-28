// Simulator workspace: shows the true state of the virtual bench beside the tablet page.
const $=id=>document.getElementById(id);
let state=null,lastSteps=0;
const post=body=>fetch('/sim/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json()).catch(()=>({}));
const STATES=['UNCOMMISSIONED','UNHOMED','HOMING','READY','PANNING','CENTERING','REFERENCING','HALTED','REFERENCE_FAULT','HARD_FAULT','BENCH_SCAN'];
const FAULTS=['reference','sensor-wiring','driver','hard-timeout'];
function telemetry(line){
  if(!line)return null;const p=line.split('|');if(p[1]!=='T')return null;
  const mask=Number(p[5]);
  return {uptime:Number(p[3]),state:STATES[Number(p[4])]??'?',faults:FAULTS.filter((_,j)=>mask&(1<<j)),yaw:p[6]==='-1'?null:Number(p[6])/1000};
}
function render(s){
  state=s;const b=s.bench,t=telemetry(b.telemetry_line);
  $('vehicle-tools').hidden=!s.car;
  if(s.car)$('vehicle-state').textContent=s.car.gear+' · '+s.car.indicator+' · '+(s.car.bonded?'paired':s.car.pairing_open?'pairing open':'unpaired');
  $('clock').textContent=`sim time ${(b.sim_ms/1000).toFixed(1)} s · speed ${s.speed}×${s.lag_ms>20?' · lagging '+s.lag_ms+' ms':''}`;
  $('head').setAttribute('transform',`rotate(${b.head.deg.toFixed(2)})`);
  $('sensor').classList.toggle('active',!b.hall.pin_high);$('strip').classList.toggle('on',b.lamp_on);
  $('b-head').textContent=b.head.deg.toFixed(2)+'°';
  $('b-yaw').textContent=!b.powered?'Pico off':t?.yaw==null?'unknown':t.yaw.toFixed(2)+'°';
  $('b-slip').textContent=b.head.slip_deg.toFixed(1)+'°';
  $('b-field').textContent=`${b.hall.field_mT.toFixed(1)} mT · ${b.hall.active?'switch ON':'switch off'}`;
  const pulse=b.driver.steps_seen!==lastSteps;lastSteps=b.driver.steps_seen;
  $('p-step').className=pulse?'pulse':'';$('p-dir').className=b.pins.dir?'hi':'';$('p-enn').className=b.pins.enn?'hi':'';$('p-home').className=b.pins.home?'hi':'';$('p-lamp').className=b.pins.lamp?'hi':'';
  $('p-enn').textContent=`EN_N GP6 ${b.pins.enn===null?'float':b.pins.enn?'HIGH (off)':'LOW (on)'}`;$('p-home').textContent=`HOME GP13 ${b.pins.home?'HIGH':'LOW'}`;
  $('b-state').textContent=!b.powered?'Pico off':t?.state??'--';$('b-faults').textContent=t?.faults.length?t.faults.join(', '):'none';
  $('b-uptime').textContent=t?(t.uptime/1000).toFixed(1)+' s':'--';
  const r=b.resets.at(-1);$('b-reset').textContent=r?`${r.reason} @ ${(r.at_ms/1000).toFixed(1)} s`:'--';
  $('b-flash').textContent=`${b.chip.flash.erases} / ${b.chip.flash.programs}`;$('b-overrun').textContent=`link ${b.chip.uart0_overruns} · driver ${b.chip.uart1_overruns}`;
  $('b-driver').textContent=!b.driver.powered?'no power':b.driver.enabled?(b.driver.standstill?`enabled, holding (${b.driver.phase_ma} mA req.)`:`enabled, stepping (${b.driver.phase_ma} mA req.)`):'disabled';
  $('b-current').textContent=`${b.driver.run_ma} / ${b.driver.hold_ma} mA`;$('b-micro').textContent=String(b.driver.microsteps);
  $('b-steps').textContent=`${b.driver.steps_seen} / ${b.driver.steps_lost}`;$('b-ifcnt').textContent=String(b.driver.ifcnt);
  for(const btn of document.querySelectorAll('[data-fault]')){
    const v=b.faults[btn.dataset.fault];
    const on='bool' in btn.dataset?('invert' in btn.dataset?!v:Boolean(v)):String(v)===btn.dataset.value;
    btn.classList.toggle('active',on);
  }
  document.querySelector('[data-toggle=powered]').classList.toggle('on',b.powered);
  document.querySelector('[data-host]').classList.toggle('on',s.host.attached);document.querySelector('[data-camera]').classList.toggle('on',s.host.camera);
  $('job').textContent=s.job.running?'Commissioning: '+s.job.message:s.job.result?(s.job.result.ok?'Commissioning finished: simulated record stored in emulated flash.':'Commissioning failed: '+s.job.result.error):'Commissioning idle. The virtual droid starts uncommissioned, like a new Pico.';
  $('commission').disabled=s.job.running;
  $('o-temp').textContent=b.chip.temperature_c+' °C';$('o-speed').textContent=s.speed+'×';$('o-lash').textContent=b.params.backlashDeg;$('o-peak').textContent=b.params.hall.peakMilliTesla;
  logs('traffic',s.traffic,x=>`<span class="${x.from}">${String(x.t).padStart(7)} ${x.from==='host'?'→':'←'} ${escape(x.line)}</span>`);
  logs('events',s.events.filter(e=>e.kind!=='tmc'),x=>`${String(x.t).padStart(7)} ${x.kind.padEnd(6)} ${escape(x.text)}`);
  $('firmware').textContent=`Firmware: ${s.firmware.file} · sha256 ${s.firmware.sha256.slice(0,16)}… · Models marked ASSUMED in src/bench.mjs are placeholders until measured on real parts.`;
}
const escape=t=>t.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const seen={};
function logs(id,rows,format){const key=rows.length+':'+(rows.at(-1)?.t??0);if(seen[id]===key)return;seen[id]=key;const pre=$(id),stick=pre.scrollTop+pre.clientHeight>=pre.scrollHeight-8;pre.innerHTML=rows.map(format).join('\n');if(stick)pre.scrollTop=pre.scrollHeight;}
async function poll(){
  try{const s=await(await fetch('/sim/state',{cache:'no-store'})).json();
    if(!$('tablet').src)$('tablet').src='/station#token='+s.token;
    $('open-tablet').href='/station#token='+s.token;render(s);}catch{$('clock').textContent='simulator not reachable';}
  setTimeout(poll,100);
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||!state)return;
  if(b.dataset.fault){
    const name=b.dataset.fault,current=state.bench.faults[name];
    if('bool' in b.dataset)post({type:'fault',name,value:!current});
    else if(name==='linkErrorRate')post({type:'fault',name,value:current?0:Number(b.dataset.value)});
    else post({type:'fault',name,value:current===b.dataset.value?'ok':b.dataset.value});
  }else if(b.dataset.slip)post({type:'slip',deg:Number(b.dataset.slip)});
  else if('host' in b.dataset)post({type:'host',attached:!state.host.attached});
  else if('camera' in b.dataset)post({type:'camera',on:!state.host.camera});
  else if(b.dataset.cue){
    const rear=b.dataset.cue==='rear';
    post({type:'car',gear:rear?'R':'D',speed_kph:rear?3:8,indicator:rear?'off':b.dataset.cue});
  }
  else if(b.dataset.action==='power')post({type:'power',on:!state.bench.powered});
  else if(b.dataset.action==='factory'){if(confirm('Erase the simulated commissioning record?'))post({type:'factory'});}
  else if(b.dataset.action)post({type:b.dataset.action});
});
$('s-temp').addEventListener('input',e=>post({type:'chip_temp',value:Number(e.target.value)}));
$('s-speed').addEventListener('input',e=>post({type:'speed',value:Number(e.target.value)}));
$('s-lash').addEventListener('input',e=>post({type:'param',path:'backlashDeg',value:Number(e.target.value)}));
$('s-peak').addEventListener('input',e=>post({type:'param',path:'hall.peakMilliTesla',value:Number(e.target.value)}));
poll();
