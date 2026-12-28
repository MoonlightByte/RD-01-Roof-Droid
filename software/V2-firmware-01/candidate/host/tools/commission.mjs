// Future bench CLI only. Importing does not open a port. No network endpoint.
import {CommissionClient} from './commission-client.mjs';
import {createReadStream,openSync,write as fsWrite,closeSync} from 'node:fs';
import {writeFile,stat} from 'node:fs/promises';import {spawnSync} from 'node:child_process';import {createInterface} from 'node:readline';import {fileURLToPath} from 'node:url';
export function cancelSession({client,sessionOpen,stopKeep,close}){
 client.cancelled=true;stopKeep();if(!sessionOpen){close();return Promise.resolve();}
 return client.request('ABORT').catch(()=>{}).finally(close);
}
export async function main(argv=process.argv.slice(2)){
 const deviceIndex=argv.indexOf('--device'),recordIndex=argv.indexOf('--record');
 if(argv.includes('--help')||deviceIndex<0||recordIndex<0){console.log('Future authorized bench: node tools/commission.mjs --device /dev/serial0 --record /path/new-record.json [--allow-bench]\nRead-only by default. See COMMISSIONING-GUIDE.md. No device opened by --help.');return;}
 const device=argv[deviceIndex+1],record=argv[recordIndex+1],allow=argv.includes('--allow-bench');if(process.platform!=='linux'||!device?.startsWith('/dev/')||!record)throw Error('Prepared Linux target/device and new record path required');
 try{await stat(record);throw Error('Record already exists; preserve it and choose a new name');}catch(e){if(e.code!=='ENOENT')throw e;}
 if(allow&&process.getuid()!==0)throw Error('Motor-capable commissioning requires local OS root authentication');
 const service=spawnSync('systemctl',['is-active','--quiet','rd01.service']);if(service.status!==3)throw Error('Normal host must be installed and explicitly stopped; cannot prove inactive');
 const setup=spawnSync('stty',['-F',device,'115200','raw','-echo','-ixon','-ixoff']);if(setup.status!==0)throw Error('Serial configuration failed');
 const fd=openSync(device,'r+');const input=createReadStream(null,{fd,autoClose:false});let client;
 const send=line=>new Promise((resolve,reject)=>{const b=Buffer.from(line,'ascii');let n=0;function part(){fsWrite(fd,b,n,b.length-n,null,(e,count)=>{if(e||!count){reject(e??Error('No write progress'));return;}n+=count;if(n===b.length)resolve();else part();});}part();});
 client=new CommissionClient({send});input.on('data',b=>client.bytes(b));input.on('error',e=>{console.error(e.message);});const terminal=createInterface({input:process.stdin,output:process.stdout});
 const result={schema:2,source:'future bench device; not proof of physical acceptance',started_utc:new Date().toISOString(),device,observations:[],physical_results:{home_repeatability:null,hall_windows:null,turning_drag:null,current_torque:null,temperature:null,lamp:null},trace:[]};let timer=null,keepPending=false,sessionOpen=false;
 const startKeep=()=>{timer=setInterval(()=>{if(keepPending)return;keepPending=true;client.request('KEEP').catch(e=>{console.error(e.message);clearInterval(timer);timer=null;}).finally(()=>keepPending=false);},150);};
 console.log('No automatic motion. Commands: status, raw, config, driver-read, profile-status, begin SUPPORTED_CLEAR, driver 0 110 500 300 8 1, direction 0|1, scan -1|1, scan-negative, scan-positive, windows tolerance_steps home_speed_mdeg_s approach01 ACK_BOTH_SCANS, lamp 0..1000, move enable|centre|recover|stop|yaw [mdeg], sequence, evidence 15 evidence-file, confirm record_code ACK_VALUES, finalize PHYSICAL_CHECKS_COMPLETE, abort, quit.');
 const interrupt=()=>{void cancelSession({client,sessionOpen,stopKeep:()=>clearInterval(timer),close:()=>terminal.close()});};process.once('SIGINT',interrupt);
 try{for await(const text of terminal){const p=text.trim().split(/\s+/);if(!p[0])continue;if(p[0]==='quit')break;try{let reply;const number=i=>{if(!/^-?\d+$/.test(p[i]??''))throw Error('Integer required');return Number(p[i]);};const mutate=()=>{if(!allow)throw Error('Read-only: --allow-bench is required');};
 if(p[0]==='status')reply=await client.request('READ',[0]);else if(p[0]==='raw')reply=await client.raw();else if(p[0]==='scan-negative')reply=await client.request('READ',[5]);else if(p[0]==='scan-positive')reply=await client.request('READ',[6]);else if(p[0]==='config')reply=await Promise.all([1,2].map(k=>client.request('READ',[k])));else if(p[0]==='profile-status')reply=await client.request('READ',[7]);else if(p[0]==='driver-read')reply=await client.request('READ',[4]);
 else{mutate();if(p[0]==='begin'&&p[1]==='SUPPORTED_CLEAR'){reply=await client.request('BEGIN',[1,1]);sessionOpen=true;startKeep();}
 else if(p[0]==='driver'&&p.length===7)reply=await client.request('DRIVER',[1,2,3,4,5,6].map(number));
 else if(p[0]==='direction')reply=await client.request('DIRECTION',[number(1)]);
 else if(p[0]==='scan'&&['-1','1'].includes(p[1]))reply=await client.request('SCAN',[number(1)]);
 else if(p[0]==='windows'&&p[4]==='ACK_BOTH_SCANS')reply=await client.request('WINDOWS',[number(1),number(2),number(3),1,1]);
 else if(p[0]==='lamp')reply=await client.request('LAMP',[number(1)]);
 else if(p[0]==='move'){const actions={enable:1,yaw:2,centre:3,recover:4,stop:5};if(!Object.hasOwn(actions,p[1]))throw Error('Unknown motion');reply=await client.request('MOVE',[actions[p[1]],p[1]==='yaw'?number(2):0]);}
 else if(p[0]==='sequence')reply=await client.sequence();
 else if(p[0]==='evidence'){if(!p[2]||(await stat(p[2])).isDirectory())throw Error('Existing physical evidence file reference required');reply=await client.request('EVIDENCE',[number(1)]);result.observations.push({operator_asserted_mask:number(1),evidence_file:p[2]});}
 else if(p[0]==='confirm'&&p[2]==='ACK_VALUES')reply=await client.request('CONFIRM',[number(1),1]);
 else if(p[0]==='finalize'&&p[1]==='PHYSICAL_CHECKS_COMPLETE'){reply=await client.request('FINISH');sessionOpen=false;clearInterval(timer);timer=null;}
 else if(p[0]==='abort'){reply=await client.request('ABORT');sessionOpen=false;clearInterval(timer);timer=null;}
 else throw Error('Unknown command or missing confirmation');}
 result.observations.push({command:p[0],at_utc:new Date().toISOString(),reply});console.log(JSON.stringify(reply));
 }catch(e){result.observations.push({command:p[0],error:e.message});console.error(e.message);}}
 }finally{process.removeListener('SIGINT',interrupt);clearInterval(timer);if(sessionOpen){try{await client.request('ABORT');}catch{}}result.trace=client.trace;result.ended_utc=new Date().toISOString();await writeFile(record,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});terminal.close();input.destroy();closeSync(fd);}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1])main().catch(e=>{console.error(e.message);process.exitCode=1;});
