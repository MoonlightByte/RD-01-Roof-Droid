// Ties the bench and the host together and advances simulation time.
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Bench} from './bench.mjs';
import {HostBridge} from './host.mjs';

const here=dirname(fileURLToPath(import.meta.url));
export const paths={
  bootrom:resolve(here,'../rom/b2.bin'),
  uf2:resolve(here,'../../V2-firmware-01/artifacts/rd01_v2.uf2'),
  state:resolve(here,'../state/virtual-droid.json'),
};
const SLICE=5e6;   // 5 ms of simulation per step

export class World {
  // Keep the existing FW01 demo reproducible. Alternate images use strict
  // TMC timing and must never consume or update the tablet demo journal.
  constructor({stateFile=paths.state,persist=true,firmware=paths.uf2,enforceRelease=firmware!==paths.uf2}={}){
    if(persist && firmware!==paths.uf2)throw Error('Alternate firmware requires persist:false');
    this.stateFile=stateFile;this.persist=persist;
    let saved=null;
    if(persist&&existsSync(stateFile))try{saved=JSON.parse(readFileSync(stateFile,'utf8'));}catch{saved=null;}
    this.bench=new Bench({bootrom:readFileSync(paths.bootrom),uf2:readFileSync(firmware),saved,enforceRelease});
    this.host=new HostBridge(this.bench);this.host.attach();
    this.sleepers=[];this.speed=1;this.lagMs=0;this.running=false;this.busy=null;
  }
  get nanos(){return this.bench.board.nanos;}
  get ms(){return this.host.now();}
  /** Advances simulation time by `ms`, letting pending promises run between slices. */
  async advance(ms){
    const end=this.nanos+ms*1e6;
    while(this.nanos<end){
      this.bench.board.runTo(Math.min(end,this.nanos+SLICE));
      this.host.service();
      if(this.sleepers.length){const now=this.nanos;this.sleepers=this.sleepers.filter(s=>{if(now>=s.at){s.resolve();return false;}return true;});}
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(this.bench.flashDirty){this.bench.flashDirty=false;this.save();}
  }
  /** Resolves after `ms` of simulation time (something else must be advancing the world). */
  sleep(ms){return new Promise(resolve=>this.sleepers.push({at:this.nanos+ms*1e6,resolve}));}
  save(){
    if(!this.persist)return;
    mkdirSync(dirname(this.stateFile),{recursive:true});
    writeFileSync(this.stateFile,JSON.stringify({note:'SIMULATED virtual droid state: head position and the Pico commissioning journal sectors',...this.bench.saved()},null,1));
  }
  /** Runs in step with the wall clock until stop() is called. */
  async run(){
    this.running=true;let wall=performance.now();
    while(this.running){
      const now=performance.now(),due=(now-wall)*this.speed;wall=now;
      const step=Math.min(due,100);this.lagMs=due-step;      // never try to catch up more than 100 ms
      if(step>0)await this.advance(step);
      await new Promise(resolve=>setTimeout(resolve,4));
    }
  }
  stop(){this.running=false;this.save();}
}
