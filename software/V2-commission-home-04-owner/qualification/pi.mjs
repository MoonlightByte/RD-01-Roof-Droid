// Pi foreground operator only, inherited locked UART on fd 8. No web route.
import {createReadStream,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {CommissionClient} from '../host/client.mjs';
import {issues} from './evidence.mjs';
import {qualify} from './session.mjs';
import {verify,synchronize} from './protocol.mjs';

async function main([mode,input,output,...rest]){
  const cold=mode==='--verify-cold';
  assert.ok((cold||mode==='--supported-clear')&&input&&output&&!rest.length,'Expected operator mode, input and new log');
  const text=readFileSync(input,'utf8');
  const record=cold?JSON.parse(text.trim().split('\n').find(line=>JSON.parse(line).event==='pending-save')).record:null;
  const evidence=cold?null:JSON.parse(text);
  if(!cold){
    assert.deepEqual(issues(evidence),[],'Mechanical scope or physical history differs');
  }
  writeFileSync(output,'',{flag:'wx',mode:0o600});
  const log=row=>{
    const line=JSON.stringify({utc:new Date().toISOString(),...row});
    writeFileSync(output,line+'\n',{flag:'a',flush:true});console.log(line);
  };
  let alive=true,last=-Infinity,partial='',gate;
  const present=()=>alive&&cli.now()-last<400;
  const cli=new CommissionClient({send:line=>{
    const [,type,,,,op,arg]=line.split('|');
    if(type!=='Q'){
      assert.equal(type,'K');
      if(cold)assert.equal(op,'READ');
      if(op==='LAMP')assert.equal(arg,'0');
      if(!cold&&op!=='ABORT')assert.ok(present(),'Operator lost');
    }
    writeFileSync(8,line);
  }});
  const cancel=()=>{alive=false;cli.cancelled=true;};
  for(const sig of ['SIGHUP','SIGINT','SIGTERM'])process.on(sig,cancel);
  const uart=createReadStream(null,{fd:8});
  uart.on('data',chunk=>cli.bytes(chunk));uart.on('error',cancel);uart.on('end',cancel);
  if(!cold){
    process.stdin.setEncoding('utf8');
    process.stdin.on('data',chunk=>{
      const lines=(partial+chunk).split('\n');partial=lines.pop();
      if(partial.length>64)return cancel();
      for(const line of lines){
        if(line==='KEEP'&&(last===-Infinity||present()))last=cli.now();
        else if(gate&&present()&&line===gate.phrase){gate.resolve(line);gate=null;}
        else return cancel();
      }
    });
    for(const event of ['end','error','close'])process.stdin.on(event,cancel);
  }
  await wait(500);
  if(cold){
    await synchronize(cli,wait);
    log({event:'cold-verified',result:await verify(cli,record,{cold:true})});
  }else{
    // Allow the laptop to detect a stalled return link even during long scans.
    setInterval(()=>{
      const t=cli.lastTelemetry;
      if(t&&cli.now()-t.sampled_at<350)console.log(JSON.stringify({
        event:'telemetry',state:t.state,boot:t.boot,ms:t.uptime_ms,yaw:t.yaw_deg,faults:t.faults
      }));
    },200);
    const review=phrase=>new Promise(resolve=>{gate={phrase,resolve};});
    await qualify({cli,wait,present,review,log,evidence});
  }
}
main(process.argv.slice(2)).then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1);});
