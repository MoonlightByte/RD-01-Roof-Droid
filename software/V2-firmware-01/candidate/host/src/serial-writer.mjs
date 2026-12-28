import {write as fsWrite} from 'node:fs';
import {monotonicMs} from './observations.mjs';
// One complete frame at a time; no interleaving of clock probes, heartbeats or commands.
export class SerialWriter {
  constructor(fd,{write=fsWrite,clock=monotonicMs,onError=()=>{}}={}){this.fd=fd;this.write=write;this.clock=clock;this.onError=onError;this.queue=[];this.current=null;this.closed=false;}
  send(line,expires=this.clock()+50){return new Promise((resolve,reject)=>{
    if(this.closed||this.queue.length>=8){reject(Error('Serial writer unavailable'));return;}
    this.queue.push({buffer:Buffer.from(line,'ascii'),offset:0,expires,resolve,reject});this.drain();
  });}
  // Ideal wire time does not bound Node scheduling, buffering, callbacks or partial writes.
  drain(){
    if(this.closed||this.current)return;
    const p=this.queue.shift();if(!p)return;
    if(this.clock()>p.expires){p.reject(Error('Serial frame expired before transmission'));this.drain();return;}
    this.current=p;
    const part=()=>{if(this.closed)return;
      try{this.write(this.fd,p.buffer,p.offset,p.buffer.length-p.offset,null,(error,count)=>{
        if(this.closed)return;
        if(error||!Number.isInteger(count)||count<=0||count>p.buffer.length-p.offset){this.close(error??Error('Serial write made no progress'));this.onError();return;}
        p.offset+=count;
        if(p.offset<p.buffer.length)part();else{this.current=null;p.resolve();this.drain();}
      });}catch(error){this.close(error);this.onError();}
    };part();
  }
  close(error=Error('Serial connection closed')){this.closed=true;if(this.current){this.current.reject(error);this.current=null;}for(const p of this.queue)p.reject(error);this.queue=[];}
}
