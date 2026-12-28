// Commissions the VIRTUAL droid with the project's real CommissionClient, following the
// same steps as the bench CLI (tools/commission.mjs) and COMMISSIONING-GUIDE.md.
// The "physical evidence" acknowledgement is given by this script, so the resulting
// record is a simulation fixture. It is not a commissioning record for real hardware.
import {CommissionClient} from '../../V2-firmware-01/candidate/host/tools/commission-client.mjs';

export async function commission(world,{direction=null,toleranceSteps=20,homeSpeedMdegS=10000,approachPositive=1,progress=()=>{}}={}){
  const {bench,host}=world;
  const wasAttached=host.attached;host.detach();           // the bench CLI needs the serial port to itself
  const cli=new CommissionClient({send:async line=>bench.hostToPico(Buffer.from(line,'ascii')),clock:host.now,timeout:5000});
  bench.fromPico=byte=>cli.bytes([byte]);
  const wait=ms=>world.sleep(ms);
  const keep=async ms=>{for(let n=0;n<ms;n+=100){await cli.request('KEEP');await wait(100);}};
  let open=false;
  try{
    progress('Reading controller status');
    await wait(300);await cli.request('READ',[0]);
    progress('Opening bench session');
    await cli.request('BEGIN',[1,1]);open=true;
    const dir=direction??(bench.params.dirHighIsClockwise?1:0);
    await cli.request('DIRECTION',[dir]);
    await cli.request('DRIVER',[0,110,500,300,8,1]);
    const scans={};
    for(const d of [-1,1]){
      progress(`Scanning Hall window, direction ${d>0?'+':'-'} (one full turn at 15 deg/s)`);
      await cli.request('SCAN',[d]);
      for(let j=0;j<400;j++){await keep(100);await cli.request('READ',[0]);if(cli.lastTelemetry?.state!=='BENCH_SCAN')break;}
      const r=await cli.request('READ',[d<0?5:6]);scans[d]=r.fields;
      if(r.fields.scan_done!==1||r.fields.on_count!==1||r.fields.off_count!==1)throw Error(`Scan ${d} did not capture exactly one Hall window`);
    }
    progress('Storing Hall windows');
    await cli.request('WINDOWS',[toleranceSteps,homeSpeedMdegS,approachPositive,1,1]);
    progress('Guided sequence: HOME, +90, centre, 270, centre');
    const keeper=setIntervalSim(world,150,()=>cli.request('KEEP').catch(()=>{}));
    let trace;try{trace=await cli.sequence({wait});}finally{keeper.stop();}
    progress('Recording (simulated) evidence and saving to flash');
    await cli.request('EVIDENCE',[15]);
    const read=await cli.request('READ',[4]);
    await cli.request('CONFIRM',[read.fields.record_code,1]);
    await cli.request('FINISH');open=false;
    await wait(300);
    const final=await cli.request('READ',[0]),windows=await cli.request('READ',[1]);
    progress('Commissioned (simulated record)');
    return {ok:true,scans,windows:windows.fields,status:final.fields,driver:read.fields,sequence:trace.map(t=>({label:t.label,yaw_deg:t.controller.yaw_deg,state:t.controller.state}))};
  }catch(error){
    if(open)try{await cli.request('ABORT');}catch{/* session expires on its own */}
    progress('Commissioning failed: '+error.message);
    return {ok:false,error:error.message,telemetry:cli.lastTelemetry,trace:cli.trace.slice(-12)};
  }finally{
    bench.fromPico=null;if(wasAttached)host.attach();
  }
}
function setIntervalSim(world,ms,fn){let on=true;(async()=>{while(on){await world.sleep(ms);if(on)await fn();}})();return {stop(){on=false;}};}
