// Query the TMC before BEGIN can latch a driver setup failure. No driver
// register writes. Once setup starts, all original post-write checks still apply.
import {explainDriver} from './client.mjs';

export async function preflight(client,wait,present){
  const check=()=>{
    if(!present()||client.cancelled)throw Error('Operator not present during driver check');
  };
  const sample=async()=>{
    check();
    const r=await client.request('READ',[8]).catch(error=>{
      // A valid read of the power-up profile returns a negative match receipt.
      if(!error.reply)throw error;
      return error.reply;
    });
    const report=explainDriver(r);
    if(r.fields.valid_mask!==15)throw Error('Driver check stopped before setup: '+report.outcome+' at '+report.first_failed);
    const {GCONF_actual:g,CHOPCONF_actual:c,PWMCONF_actual:p,IFCNT_actual:i}=report.valid;
    const configured=r.accepted&&g===0xc0&&c===0x15020053&&p===0xc10d0024;
    const startup=!r.accepted&&g===0x101&&i===0&&(
      (c===0x15010053&&p===0xc80d0e24)||(c===0x10000053&&p===0xc10d0024));
    if(!configured&&!startup)throw Error('Unknown driver register profile before setup: '+JSON.stringify(report.valid));
    return {state:configured?'configured':'startup',registers:report.valid};
  };
  const first=await sample();
  for(let n=0;n<2;n++){
    await wait(100);
    const next=await sample();
    if(JSON.stringify(next)!==JSON.stringify(first))throw Error('Driver registers changed before setup');
  }
  check();
  return first;
}
