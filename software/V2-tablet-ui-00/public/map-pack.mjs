// Format 2 exists only inside the signed app. The desktop pack remains canonical.
import {cells} from './socal.mjs';

export function restore(bytes, start, count, width) {
  if (start + count * width > bytes.length) throw Error('Short map block');
  const scratch = new Uint8Array(32768 * width);
  for (let row = 0; row < count; row += 32768) {
    const n = Math.min(count - row, 32768), base = start + row * width;
    scratch.set(bytes.subarray(base, base + n * width));
    for (let j = 0; j < width; j++) {
      let at = base + j;
      for (let i = j * n, end = i + n; i < end; i++, at += width) bytes[at] = scratch[i];
    }
  }
}
export function decode(name, buffer) {
  const b = new Uint8Array(buffer);
  if (name === 'roads') {
    const [fmt,n,m] = new Uint32Array(buffer,0,3);
    if (fmt !== 1003) throw Error('Road header');
    restore(b,16,65537+3*n+1+2*m,4);
  } else if (name === 'addresses') {
    const [,names,n] = new Uint32Array(buffer,0,3);
    if (12 + names + n*14 !== b.length) throw Error('Address header');
    restore(b,12+names,n,14);
  } else if (/^b\d+$/.test(name)) {
    if (b.length % 6) throw Error('Building block');
    restore(b,0,b.length/6,6);
  } else if (/^h\d+$/.test(name)) {
    if (b.length !== 512*512*2) throw Error('Height block');
    restore(b,0,512*512,2);
    const h = new Uint16Array(buffer);
    for (let i=1;i<h.length;i++) h[i]+=h[i-1];
  }
  return buffer;
}
export async function readMap(name) {
  const r=await fetch('/socal-'+name+'.bin');
  if(!r.ok)throw Error('Missing map data');
  return decode(name,await r.arrayBuffer());
}

// Keep only the cells needed by the current frame and a small recent working set.
// Data is prepared before painting so no raster or building can vanish mid-draw.
export function sceneryCache(head, read=readMap, budget=12*1024*1024) {
  const cache=new Map(),starts=new Uint32Array(65536),sizes=new Uint32Array(256);
  let bytes=0;
  const cityId=c=>(c>>12)*16+((c>>4)&15);
  for(let c=0;c<65536;c++) {
    const id=cityId(c);
    starts[c]=sizes[id];
    sizes[id]+=6*(head[c+3]-head[c+2]);
  }
  const heights=new Array(25);
  function height(i,j) {
    const block=heights[(j>>9)*5+(i>>9)];
    return block[(j&511)*512+(i&511)];
  }
  function records(c) {
    return [cache.get('b'+cityId(c)),starts[c]];
  }
  async function prepare(rect, buildings, [left,top,right,bottom]) {
    const need=new Set();
    if(buildings)cells(rect,c=>{
      if(head[c+3]>head[c+2])need.add('b'+cityId(c));
    });
    for(let j=top>>9;j<=bottom>>9;j++)for(let i=left>>9;i<=right>>9;i++){
      need.add('h'+(j*5+i));
    }
    const missing=[...need].filter(key=>!cache.has(key));
    const size=k=>k[0]==='h'?524288:sizes[Number(k.slice(1))];
    const extra=missing.reduce((s,k)=>s+size(k),0);
    for(const [k,v] of cache) {
      if(bytes+extra<=budget)break;
      if(!need.has(k)){
        if(k[0]==='h')heights[Number(k.slice(1))]=null;
        cache.delete(k);bytes-=v.byteLength;
      }
    }
    for(let i=0;i<missing.length;i+=4) {
      await Promise.all(missing.slice(i,i+4).map(async k=>{
        const data=await read(k);
        if(data.byteLength!==size(k))throw Error('Incomplete map cell');
        const block=k[0]==='h'?new Int16Array(data):new DataView(data);
        if(k[0]==='h')heights[Number(k.slice(1))]=block;
        cache.set(k,block);
        bytes+=data.byteLength;
      }));
    }
    for(const k of need){const block=cache.get(k);cache.delete(k);cache.set(k,block)}
  }
  return {prepare,height,records,get bytes(){return bytes}};
}
