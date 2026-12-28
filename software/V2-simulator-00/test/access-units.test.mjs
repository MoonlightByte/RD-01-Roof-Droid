// The H.264 splitter and packet framing for the native tablet viewer. No camera, no decoder.
// fixtures/avc-320x180.h264 is three seconds of baseline H.264 shaped like the Pi encoder's
// output (made by droid/V2-avc-viewer-00/tools/make-fixture.py); the .json beside it lists the
// size and key flag of every access unit as the encoder produced them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AccessUnits,Packets,packet,keepAlive,HEADER,MAX_UNIT} from '../pi/access-units.mjs';
import {unitArgs,avcArgs} from '../pi/avc-service.mjs';

const stream=readFileSync(new URL('fixtures/avc-320x180.h264',import.meta.url));
const truth=JSON.parse(readFileSync(new URL('fixtures/avc-320x180.json',import.meta.url))).units;
const units=[];
{let at=0;for(const u of truth){units.push(stream.subarray(at,at+u.size));at+=u.size;}}

// A hand timer: the test decides when the pipe has been silent.
function splitter(options={}){
  const out=[];let pending=null;
  const s=new AccessUnits((unit,meta)=>out.push({unit:Buffer.from(unit),...meta}),
    {...options,setTimer:f=>(pending=f,1),clearTimer:()=>{pending=null;}});
  return {s,out,idle(){const f=pending;pending=null;if(f)f();return !!f;},armed:()=>pending!==null};
}
function same(out){
  assert.equal(out.length,units.length);
  out.forEach((o,i)=>{
    assert.ok(o.unit.equals(units[i]),'unit '+i+' differs');
    assert.equal(o.key,truth[i].key,'key flag of unit '+i);
    assert.equal(o.sequence,i);assert.equal(o.gap,false);
  });
}
function random(seed){let x=seed>>>0;return()=>((x=Math.imul(x,1664525)+1013904223>>>0)/4294967296);}

test('the fixture has the shape the Pi sends',()=>{
  assert.equal(units.length,60);
  assert.deepEqual(truth.flatMap((u,i)=>u.key?[i]:[]),[0,20,40]);
  for(const [i,u] of units.entries()){
    assert.equal(u.readUInt32BE(0),1,'four-byte start code');
    assert.equal(u[4]&31,truth[i].key?7:1);
  }
});

test('one write per picture: every picture leaves on the first silence, none waits for the next',()=>{
  const {s,out,idle}=splitter();
  units.forEach((u,i)=>{
    s.push(u);
    assert.equal(out.length,i,'nothing leaves before the pipe goes quiet');
    assert.equal(idle(),true);
    assert.equal(out.length,i+1);
  });
  same(out);
  assert.deepEqual(s.stats,{units:60,keys:3,dropped:0,truncated:0,oversize:0});
});

test('everything in one write, and one byte at a time, give the same pictures',()=>{
  for(const size of [stream.length,1,2,3,5,4096,65536]){
    const {s,out,idle}=splitter();
    for(let at=0;at<stream.length;at+=size)s.push(stream.subarray(at,at+size));
    assert.equal(out.length,59,'the last picture has no successor yet');
    idle();same(out);
    assert.equal(s.stats.truncated,0);
  }
});

test('random write sizes with silences only between pictures',()=>{
  for(let seed=1;seed<=40;seed++){
    const next=random(seed),{s,out,idle}=splitter();
    for(const u of units){
      // Sometimes two pictures arrive together; sometimes one arrives in pieces.
      for(let at=0;at<u.length;){
        const n=1+Math.floor(next()*Math.min(u.length,next()<.5?16:6000));
        s.push(u.subarray(at,at+n));at+=n;
      }
      if(next()<.7)idle();
    }
    idle();same(out);
    assert.equal(s.stats.truncated,0,'seed '+seed);
  }
});

test('a silence in the middle of a picture: that picture went out short, the rest wait for a key picture',()=>{
  // Where the first slice starts in a unit: a silence before its first byte ends nothing.
  const sliceAt=u=>{for(let i=0;i+4<u.length;i++)if(u[i]===0&&u[i+1]===0&&u[i+2]===1&&[1,5].includes(u[i+3]&31))return i+3;};
  for(const [victim,cut] of [[3,100],[3,6],[3,5],[3,4],[3,1],[25,1000],[20,7],[20,30],[20,units[20].length-1],[59,50]]){
    const {s,out,idle}=splitter();
    const short=cut>=sliceAt(units[victim])+2;
    units.forEach((u,i)=>{
      if(i===victim){s.push(u.subarray(0,cut));assert.equal(idle(),short);s.push(u.subarray(cut));}
      else s.push(u);
      idle();
    });
    if(!short){same(out);assert.equal(s.stats.truncated,0);continue;}
    assert.equal(s.stats.truncated,1,'picture '+victim+' cut at '+cut);
    const key=truth.findIndex((u,i)=>i>victim&&u.key),last=key<0?60:key;
    assert.deepEqual(out.map(o=>o.sequence),[...Array(victim+1).keys(),...Array.from({length:60-last},(_,i)=>last+i)]);
    for(const o of out){
      if(o.sequence===victim)assert.ok(o.unit.equals(units[victim].subarray(0,cut)),'the short picture');
      else assert.ok(o.unit.equals(units[o.sequence]));
      assert.equal(o.gap,o.sequence===key);
      assert.equal(o.key,truth[o.sequence].key&&o.sequence!==victim||o.sequence===victim&&truth[victim].key);
    }
    assert.equal(s.stats.dropped,last-victim-1);
  }
});

test('zeros between pictures, and a start code split across writes after a silence, are not damage',()=>{
  const {s,out,idle}=splitter();
  s.push(units[0]);idle();
  s.push(Buffer.from([0,0,0]));                     // padding, or the start of a start code
  s.push(units[1].subarray(0,3));                   // 00 00 00
  s.push(units[1].subarray(3));idle();
  s.push(units[2].subarray(0,1));s.push(units[2].subarray(1,4));s.push(units[2].subarray(4));idle();
  assert.equal(s.stats.truncated,0);
  assert.deepEqual(out.map(o=>o.sequence),[0,1,2]);
  assert.ok(out[1].unit.subarray(out[1].unit.length-units[1].length).equals(units[1]));
  assert.ok(out[2].unit.equals(units[2]));
});

test('a cut inside the parameter sets of a key picture sends nothing short',()=>{
  // Silence before any slice has arrived does not end a picture.
  const {s,out,idle,armed}=splitter();
  s.push(units[0].subarray(0,12));
  assert.equal(armed(),false);
  s.push(units[0].subarray(12));idle();
  assert.ok(out[0].unit.equals(units[0]));assert.equal(out[0].key,true);
  assert.equal(s.stats.truncated,0);
});

test('bytes before the first start code are not video',()=>{
  const {s,out,idle}=splitter();
  s.push(Buffer.concat([Buffer.from('rpicam-vid starting\n'),units[0],units[1]]));idle();
  assert.equal(out.length,2);
  assert.ok(out[0].unit.equals(units[0]));assert.ok(out[1].unit.equals(units[1]));
});

const nal=(type,...body)=>Buffer.from([0,0,0,1,type,...body]);
test('pictures in several slices stay whole; parameter sets and SEI open a new picture',()=>{
  const {s,out,idle}=splitter();
  const first=[nal(0x67,1,2),nal(0x68,3),nal(0x65,0x88,9),nal(0x65,0x40,9),nal(0x65,0x30,9)];   // SPS PPS + three IDR slices
  const second=[nal(0x06,5),nal(0x41,0x9a,7),nal(0x41,0x20,7)];                                // SEI + two slices
  const third=[nal(0x41,0x9a,8),nal(0x0c,0xff)];                                               // slice + filler
  s.push(Buffer.concat([...first,...second,...third]));idle();
  assert.deepEqual(out.map(o=>o.unit.length),[first,second,third].map(a=>Buffer.concat(a).length));
  assert.deepEqual(out.map(o=>o.key),[true,false,false]);
});

test('an IDR picture without its parameter sets is not offered as a place to start',()=>{
  const {s,out,idle}=splitter();
  s.push(Buffer.concat([nal(0x65,0x88,1),nal(0x41,0x9a,1)]));idle();
  assert.deepEqual(out.map(o=>o.key),[false,false]);
});

test('three-byte start codes',()=>{
  const {s,out,idle}=splitter();
  const short=(type,...body)=>Buffer.from([0,0,1,type,...body]);
  s.push(Buffer.concat([short(0x67,1),short(0x68,2),short(0x65,0x88,3),short(0x41,0x9a,4),short(0x41,0x9a,5)]));idle();
  assert.deepEqual(out.map(o=>[...o.unit]),[[0,0,1,0x67,1,0,0,1,0x68,2,0,0,1,0x65,0x88,3],[0,0,1,0x41,0x9a,4],[0,0,1,0x41,0x9a,5]]);
});

test('a runaway picture is dropped whole and the stream resumes at a key picture',()=>{
  const {s,out,idle}=splitter();
  s.push(units[0]);idle();
  s.push(Buffer.concat([nal(0x41,0x9a),Buffer.alloc(MAX_UNIT,0x55)]));
  assert.equal(s.stats.oversize,1);
  for(let i=1;i<25;i++){s.push(units[i]);idle();}
  assert.deepEqual(out.map(o=>o.sequence).slice(0,3),[0,20,21]);   // the runaway took no number; 1..19 were dropped
  assert.equal(out[1].key,true);assert.equal(out[1].gap,true);
  assert.ok(out[1].unit.equals(units[20]));
});

test('packets carry size, sequence, time and flags, and refuse anything else',()=>{
  const seen=[],reader=new Packets(p=>seen.push(p));
  const a=packet(units[0],{sequence:7,key:true},0x1_0000_0005),b=packet(units[1],{sequence:0xffffffff,gap:true},9);
  const all=Buffer.concat([keepAlive(3),a,b]);
  for(let at=0;at<all.length;at+=997)reader.push(all.subarray(at,at+997));
  assert.deepEqual(seen.map(p=>[p.size,p.sequence,p.sent,p.key,p.gap]),
    [[0,0,3,false,false],[units[0].length,7,5,true,false],[units[1].length,0xffffffff,9,false,true]]);
  assert.ok(seen[1].bytes.subarray(HEADER).equals(units[0]));
  for(const [at,value] of [[13,2],[14,1],[15,1],[12,4],[0,0x7f]]){
    const bad=Buffer.from(a);bad[at]=value;
    assert.throws(()=>new Packets(()=>{}).push(bad),/Unrecognized/);
  }
});

test('the native viewer asks the encoder for one key picture a second and nothing else new',()=>{
  for(const rate of [2,4,6]){
    const args=unitArgs(rate),old=avcArgs(rate);
    assert.equal(args[args.indexOf('--intra')+1],'20');
    assert.equal(old[old.indexOf('--intra')+1],'10');
    assert.deepEqual(args.filter((_,i)=>i!==args.indexOf('--intra')+1),old.filter((_,i)=>i!==old.indexOf('--intra')+1));
    assert.ok(args.includes('--inline')&&args.includes('--flush')&&args.includes('--post-process-file'));
  }
  assert.throws(()=>unitArgs(5));
});
