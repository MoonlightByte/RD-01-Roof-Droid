import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
export async function readSnapshot({directory='/run/rd01-camera',clock=()=>Number(process.hrtime.bigint()/1000000n)}={}){
 const meta=JSON.parse(await readFile(directory+'/snapshot.json','utf8')),now=clock();
 if(meta.schema!==1||!Number.isSafeInteger(meta.sequence)||meta.sequence<0||!Number.isFinite(meta.published_mono_ms)||now-meta.published_mono_ms<0||now-meta.published_mono_ms>1500||!/^[a-f\d]{64}$/.test(meta.sha256??''))throw Error('stale snapshot');
 const data=await readFile(directory+'/latest.jpg');if(data.length<4||data.length>4*1024*1024||data[0]!==255||data[1]!==216||data.at(-2)!==255||data.at(-1)!==217||createHash('sha256').update(data).digest('hex')!==meta.sha256)throw Error('snapshot mismatch');
 return {data,sequence:meta.sequence};
}
