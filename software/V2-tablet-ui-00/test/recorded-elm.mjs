// Local-only ELM serial emulator. Rewrap the recorder's decoded bytes in
// BMW extended-address single and multi-frame replies. Never open a radio.
import assert from 'node:assert/strict';
import {makeDongle} from '../host/bluez.mjs';
import {reads} from '../host/vehicle-feed.mjs';
const names=new Map(Object.entries(reads).map(([k,id])=>[id,k]));
const hex=n=>n.toString(16).padStart(2,'0').toUpperCase();

export function recording(text){
  const [version,,, ...lines]=text.trimEnd().split(/\r?\n/);
  if(!/^# RD01 Car Recorder 1\.[01]$/.test(version))throw Error('Expected a recorder log');
  const timed=version.endsWith('1.1'),events=[];
  let pending,last=0,other=0;
  for(const row of lines){
    const [ms,mod,id,result,raw]=row.split('\t'),end=Number(ms);
    assert.ok(Number.isFinite(end)&&end>=last);
    last=end;
    if(result==='request'){pending={at:end,id};continue;}
    if(result==='volts'&&/^\d+(\.\d+)?V$/.test(raw)){
      events.push({key:'volts',result,raw,at:end,end});continue;
    }
    if(result==='note'&&/^(lost:|dongle )/.test(raw)){pending=null;events.push({reset:true,end});continue;}
    if(mod==='#')continue;
    const key=names.get(mod+id);
    if(timed)assert.equal(pending?.id,mod+id);
    const at=timed?pending.at:end;
    pending=null;
    if(!key){other++;continue;}
    events.push({key,mod,id,result,raw,at,end});
  }
  return {timed,events,other,last};
}

export function frames(mod,id,raw){
  assert.match(raw,/^(?:[0-9A-F]{2})*$/);
  const data='62'+id+raw,size=data.length/2,h='6'+mod+'F1';
  if(size<=6)return [h+hex(size)+data];
  const out=[h+hex(16+(size>>8))+hex(size&255)+data.slice(0,10)];
  for(let p=10;p<data.length;p+=12)out.push(h+hex(32+(out.length&15))+data.slice(p,p+12));
  return out;
}

export function recorderPort(){
  let active=null,module=null,commands=0,connections=0;
  const open=(_address,{onData})=>{
    connections++;
    return {close(){},write(line){
      const cmd=line.trim();
      let answer;
      if(cmd==='ATRV'){assert.equal(active.key,'volts');answer=active.raw;}
      else if(cmd.startsWith('AT')){
        if(cmd.startsWith('ATCEA'))module=cmd.slice(5);
        answer=cmd==='ATZ'?'ELM327 v2.2':'OK';
      }else{
        assert.equal(cmd,'22'+active.id);assert.equal(module,active.mod);commands++;
        const {result,raw,id}=active;
        if(result==='ok')answer=frames(module,id,raw).join('\r');
        else if(result==='refused')answer='6'+module+'F1037F22'+raw.slice(0,2);
        else if(result==='bad')answer=raw.replaceAll('|','\r');
        else answer='NO DATA';
      }
      // Fragment each reply to exercise the parser's prompt boundary.
      onData(answer.slice(0,3));onData(answer.slice(3)+'\r>');
    }};
  };
  const dongle=makeDongle({open});
  return {dongle,select:e=>{active=e;},stats:()=>({commands,connections})};
}
