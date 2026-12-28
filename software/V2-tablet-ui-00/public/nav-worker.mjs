import {unpackAddresses} from "./addresses.mjs";
let addressPack,packed;
// This worker receives only the regional pack, display coordinates and requested end points.
// It has no station connection, credentials, voice interface or motion controls.
import {unpack,environment,describe} from './socal.mjs';
import {sceneryCache,readMap} from './map-pack.mjs';
import {paint,prepareView} from './nav-scene.mjs';
let net,terrain,canvas,route;
self.onmessage=async ({data:m})=>{
  const {id,op}=m;
  try{
    if(op==='init'){
      canvas=new OffscreenCanvas(1,1);
      if(!canvas.getContext('2d',{alpha:false,willReadFrequently:true})||!canvas.transferToImageBitmap)
        throw Error('Canvas unavailable');
      packed=m.packed;
      net=unpack(m.buffers[0]);terrain=environment(...m.buffers.slice(1),packed?sceneryCache:null);
      self.postMessage({id});
    }else if(op==='address'){
      addressPack??=(packed?readMap('addresses'):fetch('/socal-addresses.bin').then(res=>{
        if(!res.ok)throw Error('Missing address pack');
        return res.arrayBuffer();
      })).then(unpackAddresses).catch(e=>{addressPack=null;throw e});
      self.postMessage({id,value:(await addressPack)(m.query)});
    }else if(op==='route'){
      const result=net.route(m.a,m.b);
      self.postMessage({id,value:result?{path:result.path,turns:result.turns}:null});
    }else if(op==='pin'){
      self.postMessage({id,value:net.snap(m.p)>=0});
    }else if(op==='draw'){
      if('path' in m)route=m.path?describe(m.path,net.name,m.turns):null;
      await prepareView(terrain,m.view,m.rect);
      paint(canvas,net,terrain,m.view,route,m.d,m.action,m.rect);
      const value=canvas.transferToImageBitmap();
      self.postMessage({id,value},[value]);
    }
  }catch(error){self.postMessage({id,error:String(error.message)})}
};
