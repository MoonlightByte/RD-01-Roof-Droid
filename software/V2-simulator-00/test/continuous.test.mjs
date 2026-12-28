import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {once} from 'node:events';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {DriverFrames,continuousArgs,keyPicture,startContinuous} from '../pi/continuous.mjs';
import {Packets} from '../pi/access-units.mjs';

const stream=readFileSync(new URL('fixtures/avc-320x180.h264',import.meta.url));
const truth=JSON.parse(readFileSync(new URL('fixtures/avc-320x180.json',import.meta.url))).units;
let at=0;
const units=truth.map(({size})=>{const data=stream.subarray(at,at+size);at+=size;return data;});
function framed(unit){
  const header=Buffer.alloc(4);
  header.writeUInt32BE(unit.length);
  return Buffer.concat([header,unit]);
}

test('raw camera keeps AI and 720p20, no extra metadata on the pipe',()=>{
  const args=continuousArgs('');
  const alternate=continuousArgs('/tmp/vision');
  assert.equal(alternate[alternate.indexOf('--post-process-file')+1],'/tmp/vision/observations.json');
  assert.equal(alternate[alternate.indexOf('--post-process-libs')+1],'/tmp/vision/postproc');
  assert.equal(alternate[alternate.indexOf('--codec')+1],'yuv420');
  assert.ok(!args.includes('--post-process-libs'));
  for(const [flag,value] of Object.entries({'--width':'1280','--height':'720','--codec':'yuv420',
    '--framerate':'20','--output':'-','--post-process-file':'/opt/rd01/camera/share/rpi-camera-assets/rd01-observations.json'}))
    assert.equal(args[args.indexOf(flag)+1],value);
});

test('hardware picture boundaries survive split and joined reads, H.264 only',()=>{
  const input=Buffer.concat(units.map(framed));
  const got=[];
  const frames=new DriverFrames(data=>got.push(data));
  for(let i=0;i<input.length;i+=353)frames.push(input.subarray(i,i+353));
  assert.deepEqual(got,units);
  assert.deepEqual(units.map(keyPicture),truth.map(u=>u.key));
  assert.equal(keyPicture(Buffer.from('0000016580','hex')),false);
});

test('invalid driver output is rejected before relaying a frame',()=>{
  for(const data of [Buffer.alloc(4),Buffer.from('04000000','hex'),Buffer.from('04100001','hex')])
    assert.throws(()=>new DriverFrames(()=>{}).push(data));
});

function fake(t,idle=false){
  const directory=mkdtempSync(join(tmpdir(),'rd01-video-'));
  const commands=[],procs=[];
  let failures=0;
  const child=()=>{
    const control=new PassThrough();
    control.on('data',b=>commands.push(b[0]));
    let exit;
    const proc={stdin:new PassThrough(),stdout:new PassThrough(),stdio:[null,null,null,control],
      finished:new Promise(resolve=>{exit=resolve;})};
    proc.exit=exit;procs.push(proc);return proc;
  };
  const live=startContinuous({helper:'encoder',camera:'camera',child,stop:proc=>proc.exit(),
    clock:()=>200,idle,directory,onFailure:()=>failures++});
  t.after(async()=>{await live.close();rmSync(directory,{recursive:true,force:true});});
  return {live,commands,procs,directory,failures:()=>failures};
}

test('exclusive viewer, keyframe join, new AVC viewer after release without another camera process',async t=>{
  const {live,commands,procs,directory}=fake(t);
  const viewer=new PassThrough(),other=new PassThrough(),got=[];
  const decoder=new Packets(p=>got.push(p));
  viewer.on('data',chunk=>decoder.push(chunk));
  live.open(viewer,4);live.open(other,2);
  assert.equal(other.destroyed,true);
  const output=procs[0].stdout;
  for(const b of [framed(units[1]),framed(units[0]),framed(units[1])])output.write(b);
  assert.deepEqual(got.map(p=>[p.sequence,p.key]),[[0,true],[1,false]]);
  const done=once(viewer,'close');viewer.destroy();await done;
  assert.deepEqual(commands,[1]);
  output.write(framed(units[0]));
  const next=new PassThrough();
  live.open(next,4);
  assert.deepEqual(commands,[1,1]);
  output.write(framed(units[1]));
  assert.equal(next.readableLength,0);
  output.write(framed(units[0]));
  assert.ok(next.readableLength>0);
  assert.equal(procs.length,2);
});

test('helper error closes viewer and requests AVC restart just once',async t=>{
  const {live,procs,failures}=fake(t);
  const viewer=new PassThrough();
  live.open(viewer,4);
  procs[0].stdout.write(Buffer.alloc(4));
  await wait(10);
  assert.ok(viewer.destroyed);
  assert.equal(failures(),1);
});

test('idle heartbeats stay local, next viewer must start on a fresh keyframe',async t=>{
  const {live,commands,procs,failures}=fake(t,true);
  const stream=procs[0].stdout;
  const beat=Buffer.alloc(4,255);
  assert.throws(()=>new DriverFrames(()=>{}).push(beat));
  stream.write(beat.subarray(0,2));stream.write(beat.subarray(2));
  const first=new PassThrough();
  live.open(first,4);
  const closed=once(first,'close');first.destroy();await closed;
  const next=new PassThrough();
  live.open(next,4);
  stream.write(Buffer.concat([beat,framed(units[1])]));
  assert.equal(next.readableLength,0);
  stream.write(framed(units[0]));
  assert.ok(next.readableLength>0);
  assert.deepEqual(commands,[1,2,1]);assert.equal(failures(),0);
});

test('camera DMA keeps the control and encoded pipes separate and does not spawn a raw reader',async t=>{
  const calls=[],commands=[];
  let exit,stopped=0,failures=0;
  const control=new PassThrough(),output=new PassThrough();
  control.on('data',data=>commands.push(data[0]));
  const proc={stdio:[null,null,null,control,output],finished:new Promise(resolve=>{exit=resolve})};
  const service=startContinuous({helper:'unused',camera:'camera',direct:true,idle:true,
    child:(name,args,opts)=>{calls.push({name,args,opts});return proc},
    stop:p=>{assert.equal(p,proc);stopped++;exit()},clock:()=>100,onFailure:()=>failures++});
  t.after(()=>service.close());
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'camera');
  assert.deepEqual(calls[0].opts.stdio,['ignore','ignore','inherit','pipe','pipe']);
  assert.equal(calls[0].args[calls[0].args.indexOf('--output')+1],'/dev/null');
  const viewer=new PassThrough();
  service.open(viewer,4);
  output.write(framed(units[1]));
  assert.equal(viewer.readableLength,0);
  output.write(framed(units[0]));
  assert.ok(viewer.readableLength>0);
  const closed=once(viewer,'close');viewer.destroy();await closed;
  output.write(Buffer.alloc(4,255));
  assert.deepEqual(commands,[1,2]);
  await service.close();
  assert.equal(stopped,1);assert.equal(failures,0);
});
