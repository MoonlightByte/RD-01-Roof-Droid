// Authenticated station requests provide short-lived camera preferences.
// A disconnected client cannot leave the encoder in a reduced-quality mode.
import {writeFileSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {monotonicMs} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
export function linkProfile(directory,dynamic=false,now=monotonicMs){
  let peer,until=0,rate=20,quality=0,written=-Infinity;
  const path=join(directory,'stream-quality');
  return {
    update(address,value){
      const match=/^(20|15|12|10|8)\/(0|34|42|50)$/.exec(value??'');
      if(!match)return;
      const t=now();
      peer=address;until=t+5000;rate=Number(match[1]);
      const q=Number(match[2])||50;
      if(!dynamic||(quality===q&&t-written<1500))return;
      try{
        writeFileSync(path+'.tmp',(t+5000)+' '+q+'\n',{mode:0o600});
        renameSync(path+'.tmp',path);quality=q;written=t;
      }catch{/* The encoder uses its configured quality if this file expires. */}
    },
    rate(address){return peer===address&&now()<until?rate:20;}
  };
}
