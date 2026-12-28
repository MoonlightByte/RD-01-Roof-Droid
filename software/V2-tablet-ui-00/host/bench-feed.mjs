// One way only. The local operator publishes observations while holding
// the UART. A missing, old or invalid observation carries no authority.
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';

export const feedFile=process.env.XDG_RUNTIME_DIR
  ?process.env.XDG_RUNTIME_DIR+'/rd01-bench-frame.json':null;
export function replaceJSON(path,data){
  writeFileSync(path+'.tmp',JSON.stringify(data)+'\n',{mode:0o600});
  renameSync(path+'.tmp',path);
}
export function latestFrame(store,path=feedFile,now=monotonicMs()){
  if(!path)return null;
  try{
    const f=JSON.parse(readFileSync(path,'utf8'));
    const c=f.controller,p=f.position;
    if(!Number.isSafeInteger(f.at)||f.at>now||now-f.at>500||
       !Number.isFinite(c.sampled_at)||c.sampled_at>now||now-c.sampled_at>600||
       c.reference_valid!==false||c.yaw_deg!==null||c.faults.length||
       !['UNCOMMISSIONED','PANNING'].includes(c.state)||
       p.commissioning!==true||p.fresh!==true||p.storage_error!==false||
       p.source!=='steps'||p.basis!=='vehicle'||!Number.isFinite(p.yaw_deg)||
       p.yaw_deg<0||p.yaw_deg>=360||p.angle_deg!==p.yaw_deg)return null;
    const last=store.controller;
    if(last&&(last.boot!==c.boot||last.sequence>c.sequence||last.faults.length))return null;
    if(!last||last.sequence!==c.sequence){
      if(!store.ingestController(c,c.sampled_at))return null;
    }
    return f;
  }catch{return null;}
}
export function lastDriver(file='state/drive-status.json'){
  try{return JSON.parse(readFileSync(file,'utf8'));}catch{return null;}
}
