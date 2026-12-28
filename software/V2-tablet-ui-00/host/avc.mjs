import {createConnection} from 'node:net';
import {join} from 'node:path';
import {Packets,keepAlive} from '../../V2-simulator-00/pi/access-units.mjs';

// The stream is one encoder session. A slow reader ends the session instead of
// cutting random inter-dependent frames out of the H.264 bitstream.
export function serveTrial(res,directory,rate,allowed){
  const socket=createConnection(join(directory,'avc.sock'));
  let blocked;
  const close=()=>socket.destroy();
  const guard=setInterval(()=>{if(!allowed())close();},250);
  socket.once('connect',()=>socket.write(String(rate)));
  socket.setTimeout(12000,close);
  socket.on('data',chunk=>{
    if(res.destroyed)return close();
    socket.setTimeout(2300);
    if(!res.headersSent)res.writeHead(200,{'Content-Type':'video/mp4','Cache-Control':'no-store'});
    if(!res.write(chunk)){
      socket.pause();blocked=setTimeout(close,900);
      res.once('drain',()=>{clearTimeout(blocked);socket.resume();});
    }
  });
  res.once('close',close);res.on('error',close);socket.on('error',close);
  socket.once('close',()=>{
    clearInterval(guard);clearTimeout(blocked);
    if(!res.destroyed){if(!res.headersSent)res.writeHead(503);res.end();}
  });
}

// Native tablet viewer: the same encoder session as framed access units.
// Whole pictures only. When the tablet falls behind, pictures are dropped here until
// the next key picture instead of queueing on the Pi; the jump in sequence tells the tablet.
// Keep-alives go out until the first picture, because the camera takes a while to change hands.
// "Behind" is half a megabyte waiting in this process (about a second of pictures). It is not
// "the last write has not flushed yet": a dropped picture costs every picture up to the next key
// picture, so two pictures arriving together must both go out.
// Optional field trial for the tablet on the shared 2.4 GHz link. Spread a
// large picture over at most three writes. Never interleave two access units,
// queue another picture, or delay small frames and keep-alives.
export function pictureWriter(res,pace){
  let timer,tail;
  function flush(){
    clearTimeout(timer);
    if(tail&&!res.destroyed)res.write(tail);
    tail=null;
  }
  function send(data){
    if(tail)flush();
    if(!pace||data.length<=12288)return res.write(data);
    const part=Math.ceil(data.length/3);
    res.write(data.subarray(0,part));
    tail=data.subarray(part);
    timer=setTimeout(()=>{
      if(res.destroyed){tail=null;return;}
      res.write(tail.subarray(0,part));
      tail=tail.subarray(part);
      timer=setTimeout(flush,4);
    },4);
  }
  function cancel(){clearTimeout(timer);tail=null}
  return {send,flush,cancel};
}

export const BEHIND=512*1024;
export function serveUnits(res,directory,rate,allowed,clock=()=>Number(process.hrtime.bigint()/1000000n),continuous=false){
  const socket=createConnection(join(directory,continuous?'avc-live.sock':'avc.sock'));
  const stats={sent:0,dropped:0};
  const writer=pictureWriter(res,continuous&&process.env.RD01_AVC_PACE==='1'&&res.req?.headers?.['x-rd01-pace']==='1');
  res.once('close',writer.cancel);
  let skipping=false,started=false;
  const close=()=>socket.destroy();
  const guard=setInterval(()=>{if(!allowed())close();},250);
  const alive=()=>{if(!started&&!res.destroyed&&!res.writableLength)res.write(keepAlive(clock()));};
  const beat=setInterval(alive,400);
  const packets=new Packets(p=>{
    if(!p.size)return;
    started=true;
    writer.flush();
    if(res.writableLength>BEHIND||skipping&&!p.key){skipping=true;stats.dropped++;return;}
    if(skipping){skipping=false;p.bytes[12]|=2;}
    stats.sent++;
    writer.send(p.bytes);
  });
  socket.once('connect',()=>{
    socket.write('au '+rate);
    res.socket?.setNoDelay(true);
    res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-RD01-Video':'avc-units-v1'});
    alive();
  });
  socket.setTimeout(12000,close);
  socket.on('data',chunk=>{
    if(res.destroyed)return close();
    socket.setTimeout(2300);
    try{packets.push(chunk);}catch{close();}
  });
  res.once('close',close);res.on('error',close);socket.on('error',close);
  socket.once('close',()=>{
    clearInterval(guard);clearInterval(beat);writer.flush();
    if(!res.destroyed){if(!res.headersSent)res.writeHead(503);res.end();}
  });
  return stats;
}
