// Draws the droid's circuit and marks where it stops working. Every mark comes from a report
// the droid sent. A part it cannot test stays grey: silence is never drawn as working.
const NODES={
  tablet:['Tablet',8,60,170],pi:['Pi Zero',256,60,190],camera:['Camera',640,60,190],
  ring:['Slip ring',256,190,190],
  supply:['Power supply',22,322,180],pico:['Pico',256,322,190],line:['Data line',480,322,166],driver:['Motor driver',672,322,166],
  home:['Home sensor',22,456,180],lamps:['Lamps',256,456,190],motor:['Head motor',672,456,166]};
const WIRES={wifi:'M178 102H256',csi:'M446 102H640',upper:'M351 144V190',lower:'M351 260V322',feed:'M202 364H256',
  send:'M446 364H480',reply:'M646 364H672',hall:'M290 406V432H112V456',light:'M351 406V456',coils:'M755 406V456'};
const OFF='With the battery and USB unplugged',plural=(n,word)=>n+' '+word+(n===1?'':'s');
const LINE=['Look for damp, residue or a cracked joint at Pico GP4 and GP5, and at R1.',
  'GP4 to GP5 should read about 1,000 ohms.','GP5 to motor driver pin 5 should read close to 0 ohms.',
  'Move the board gently while measuring. A jumping number marks the bad joint.'];
const DRIVER=['Check the motor driver’s joints, or that it is fully seated.','Check that solder jumper JP_B is bridged.',
  'GP5 to motor driver pin 5 should read close to 0 ohms.','Look for damp or residue around the driver.'];
export function lasting(ms){
  const m=Math.floor(ms/60000);
  return m<1?'less than a minute':m<60?m+' min':Math.floor(m/60)+' h '+m%60+' min';
}
/** What the latest report shows. r is null without a link. */
export function trace(r,rtt=0,late=false){
  const n=Object.fromEntries(Object.keys(NODES).map(k=>[k,['idle','No data']]));
  const w=Object.fromEntries(Object.keys(WIRES).map(k=>[k,'idle']));
  const out=(title,where,detail,heading='',checks=[],since='')=>({nodes:n,wires:w,title,where,detail,heading,checks,since});
  n.tablet=['ok','Working'];
  if(!r){
    w.wifi='fail';
    return out('No link to the droid','Between the tablet and the dome','Nothing past the Wi-Fi can be tested from here.','Try this',
      ['Bring the tablet closer to the droid.','Check that the tablet is on the droid’s Wi-Fi.','Check that the droid has power.']);
  }
  const c=r.status.controller,weak=late||rtt>500;
  n.pi=['ok',Number.isFinite(r.host?.cpu_temp_c)?'Working · '+Math.round(r.host.cpu_temp_c)+' °C':'Working'];
  w.wifi=weak?'warn':'ok';
  const seeing=r.status.camera?.status==='observing';
  const napping=r.companion?.rest?.camera_off===true;
  n.camera=napping?['idle','Resting']:seeing?['ok','Working']:['fail','No picture'];w.csi=napping?'idle':seeing?'ok':'fail';
  if(!c||!(c.age_ms<=1500)){
    n.pico=['fail','No reports'];n.ring=['warn','Suspect'];w.upper=w.lower='warn';
    return out('The Pico is not reporting','Dome wiring, slip ring or lower board','The Pi is running but hears nothing from the Pico. Everything past it is untested.',OFF,
      ['Check that plug J6 on the lower board is fully seated.','Check J6 pins 4 and 5 through the slip ring to the Pi.','Check that the Pico’s joints are sound.']);
  }
  n.pico=['ok','Reporting'];n.ring=['ok','Carrying data'];w.upper=w.lower='ok';
  // The Pico takes its 5 V from the same board supply. Voltage itself is not measured.
  n.supply=['ok','Pico is running'];w.feed='ok';
  const hall=c.hall_ready===true&&!c.faults.includes('sensor-wiring');
  n.home=hall?['ok',c.hall_active?'Working · at home':'Working']:['fail','No signal'];w.hall=hall?'ok':'fail';
  const held=c.state==='HARD_FAULT';
  n.lamps=['idle',held?'Held off by fault':c.lamp_enabled?'On · not tested':'Off'];
  n.motor=['idle',held?'Held off':'Not tested'];
  const m=r.motor&&(!r.motor.boot||r.motor.boot===c.boot)?r.motor:null,e=m?.first_error,back=m?.recovery;
  const drops=back?.count>0?'It dropped out and came back '+plural(back.count,'time')+' since power-on.':'';
  if(c.faults.includes('driver')||m?.communication_fault||m?.overtemp){
    const age=e&&c.uptime_ms>=e.at_ms?'Failing for '+lasting(c.uptime_ms-e.at_ms)+'.':'';
    const state=back?.phase==='locked'?'Locked off until the droid restarts.':back?.phase==='waiting'?'Retrying by itself.':
      back?.phase==='checking'?'Answering again. Still being checked.':'';
    const since=[age,drops,state].filter(Boolean).join(' ');
    const mark=(line,driver)=>{n.line=line;n.driver=driver;w.send=line[0];w.reply=line[0]==='ok'?driver[0]:'idle';};
    if(m?.overtemp){
      mark(['ok','Working'],['fail','Too hot']);
      return out('The motor driver is too hot','Lower board: motor driver','The driver answers and reports that it overheated.',OFF,
        ['Let it cool before starting it again.','Check that the head turns freely by hand.','Check the driver’s heatsink.'],since);
    }
    if(e?.code===3||e?.code===4&&e.echo){
      mark(['ok','Working to GP5'],['fail','No answer']);
      return out('The motor driver is not answering','Lower board: motor driver',
        'The Pico hears its own message come back, so the line works as far as GP5. '+(e.code===3?'The driver sent nothing.':'The driver’s reply was cut short.'),OFF,DRIVER,since);
    }
    if(e?.code===1||e?.code===2||e?.code===4){
      mark(['fail','Failing here'],['idle','Can’t reach it']);
      const heard=e.code===1?'The Pico could not send on this line.':e.code===2?'The Pico heard nothing back, not even its own message.':
        e.bytes<4?'Only '+e.bytes+' of 4 bytes of the Pico’s own message came back.':'The Pico’s own message came back garbled.';
      return out('The Pico’s line to the motor driver has failed','Lower board: GP4, R1 or GP5',
        heard+' A bad joint, damp or a failed driver holding the line can do this.',OFF,LINE,since);
    }
    if(e?.code===5){
      mark(['warn','Damaged data'],['warn','Reply garbled']);
      return out('The motor driver’s reply is damaged','Lower board: data line or motor driver','The driver answers, but the message arrives with errors.',OFF,LINE,since);
    }
    if(e?.code===6||e?.code===7){
      mark(['ok','Working'],['warn','Settings lost']);
      return out('The motor driver lost its settings','Lower board: motor driver','The driver answers, but its settings changed. It may have lost power for a moment.',OFF,DRIVER,since);
    }
    mark(['warn','Suspect'],['warn','Suspect']);
    return out('Motor driver fault','Lower board: data line or motor driver','The droid has not reported the exact cause yet.',OFF,LINE,since);
  }
  if(m?.ok){
    n.line=['ok','Working'];n.driver=['ok','Answering'];w.send=w.reply='ok';
    if(m.raw&0x3c){
      n.motor=['fail','Short reported'];w.coils='fail';
      return out('Short in the head motor wiring','Lower board: motor plug J2, or the motor','The motor driver reports a short on its motor outputs.',OFF,
        ['Check plug J2 and its four wires for damage.','Look for damp or loose strands at the plug.']);
    }
  }else n.line=n.driver=['idle','No reading yet'];
  if(!hall)return out('Home sensor fault','Lower board: plug J7 or the home sensor','The Pico is not getting a usable home signal.',OFF,
    ['Check that plug J7 is fully seated.','Check its three wires for damage.']);
  if(c.faults.length)return out(c.faults.includes('hard-timeout')?'The head took too long to move':'The head lost its position','Head movement',
    'The parts that can be tested are answering. This fault is about movement.',OFF,['Check that nothing blocks the head.','Check motor plug J2.']);
  if(!seeing&&!napping)return out('The camera is not working','Dome: camera or its ribbon cable','The Pi is running but gets no picture.',OFF,['Check both ends of the camera ribbon cable.']);
  if(drops&&m?.ok){
    n.line=['warn','Came back'];w.send='warn';
    return out('Working now, but it dropped out earlier','Lower board: data line or motor driver',drops+' That points to a loose or damp connection.',OFF,LINE);
  }
  if(weak)return out('Weak Wi-Fi','Between the tablet and the dome','The droid is answering slowly. Its own circuit reports no fault.','Try this',['Bring the tablet closer to the droid.']);
  return out('No fault reported','','Grey parts can’t be tested from the tablet.');
}
const svg=(name,at,text)=>{
  const el=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [k,v] of Object.entries(at))el.setAttribute(k,v);
  if(text!==undefined)el.textContent=text;
  return el;
};
export function circuitPanel(late=()=>false){
  const $=id=>document.getElementById(id),map=$('circuit-map'),nodes={},wires={};
  for(const [x,y,w,h,label] of [[236,8,614,152,'DOME'],[8,282,842,270,'LOWER BOARD']])
    map.append(svg('rect',{x,y,width:w,height:h,rx:14,class:'zone'}),svg('text',{x:x+w-14,y:y+27,class:'zone-name'},label));
  for(const [id,d] of Object.entries(WIRES))map.append(wires[id]=svg('path',{d}));
  for(const [id,[name,x,y,w]] of Object.entries(NODES)){
    const g=svg('g',{}),h=id==='ring'?70:84,state=svg('text',{x:x+w/2,y:y+h-(h<84?13:18),class:'part-state'});
    g.append(svg('rect',{x,y,width:w,height:h,rx:10}),svg('text',{x:x+w/2,y:y+(h<84?27:31),class:'part-name'},name),state);
    map.append(g);nodes[id]=[g,state];
  }
  map.append(svg('text',{x:563,y:429,class:'pins'},'GP4 · R1 · GP5'));
  ['ok Working','warn Suspect','fail Failing','idle Not tested'].forEach((row,i)=>{
    const [kind,...text]=row.split(' '),y=466+i*24;
    map.append(svg('circle',{cx:500,cy:y-6,r:7,class:'key '+kind}),svg('text',{x:516,y,class:'key-name'},text.join(' ')));
  });
  let data=null,known=null,last='';
  function draw(){
    if($('circuit-sheet').hidden)return;
    const t=trace(...(data??[null]));
    if(data)known={title:t.title,at:new Date()};
    else if(known)t.since='Last reading at '+known.at.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+': '+known.title+'.';
    const key=JSON.stringify(t);
    if(key===last)return;
    last=key;
    for(const [id,[state,text]] of Object.entries(t.nodes)){nodes[id][0].setAttribute('class','part '+state);nodes[id][1].textContent=text;}
    for(const [id,state] of Object.entries(t.wires))wires[id].setAttribute('class','wire-line '+state);
    for(const k of ['title','where','detail','since','heading']){$('circuit-'+k).textContent=t[k];$('circuit-'+k).hidden=!t[k];}
    $('circuit-checks').replaceChildren(...t.checks.map(text=>Object.assign(document.createElement('li'),{textContent:text})));
    map.setAttribute('aria-label',t.title+(t.where?'. '+t.where:''));
  }
  return {draw,update(r,rtt){
    data=r?[r,rtt,late()]:null;
    // Remember the newest finding even while another page is open.
    if(data&&$('circuit-sheet').hidden)known={title:trace(...data).title,at:new Date()};
    draw();
  }};
}
