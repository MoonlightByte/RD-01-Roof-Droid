// Run against the extracted signed APK's assets/copilot directory.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {decode,sceneryCache} from '../../V2-tablet-ui-00/public/map-pack.mjs';
import {environment,cities} from '../../V2-tablet-ui-00/public/socal.mjs';
import {prepareView,projection} from '../../V2-tablet-ui-00/public/nav-scene.mjs';
const root=new URL('../../V2-tablet-ui-00/public/',import.meta.url);
const original=k=>readFileSync(new URL('socal-'+k+'.bin',root));
const tile=k=>{
 const b=readFileSync(join(process.argv[2],'socal-'+k+'.bin'));
 return decode(k,b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
};
for(const k of ['roads','addresses','land'])assert.ok(original(k).equals(Buffer.from(tile(k))),k);
const city=original('city'),height=original('height'),head=new Uint32Array(tile('city'));
assert.ok(city.subarray(0,head.byteLength).equals(Buffer.from(head.buffer)));
assert.ok(height.subarray(0,24).equals(Buffer.from(tile('height'))));
let records=0;
for(let id=0;id<256;id++){
 const start=(id>>4)*4096+(id&15)*16,rows=[];
 for(let k=start;k<start+4096;k+=256)rows.push(city.subarray(head.byteLength+head[k+2]*6,head.byteLength+head[k+18]*6));
 const bytes=Buffer.concat(rows);
 if(bytes.length)assert.ok(bytes.equals(Buffer.from(tile('b'+id))));
 records+=bytes.length/6;
}
assert.equal(records,head[1]);
for(let id=0;id<25;id++){
 const data=Buffer.from(tile('h'+id));
 for(let y=0;y<512;y++){
   const i=24+((Math.floor(id/5)*512+y)*2560+(id%5)*512)*2;
   assert.ok(height.subarray(i,i+1024).equals(data.subarray(y*1024,y*1024+1024)));
 }
}
console.log('PASS every road, address, overlay, height and building byte',records);
let reads=0;
const raw=environment(height.buffer,city.buffer,tile('land'));
const region=environment(tile('height'),tile('city'),tile('land'),h=>sceneryCache(h,k=>{reads++;return tile(k)}));
const size={width:1524,height:1000},w=size.width*1024/size.height;
for(const p of cities.slice(0,10)){
 for(const three of [true,false]){
   const view={...p,three,heading:1.1,scale:three?.85:.46};
   await prepareView(region,view,size);
   const n=reads;
   await prepareView(region,view,size);
   assert.equal(reads,n);
   const geo=projection(view,w);
   for(let x=0;x<1500;x+=81)for(let y=geo.top;y<1024;y+=48){
     const pt=geo.inverse(x,y);
     assert.equal(region.elevation(pt.x,pt.y),raw.elevation(pt.x,pt.y));
   }
   const items=g=>{let rows=[];g.structures(geo.rect,(...v)=>rows.push(v));return rows};
   assert.deepEqual(items(region),items(raw));
 }
}
console.log('PASS repeat cache hits and exact scenery in 20 views');
