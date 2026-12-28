// Exercise the tablet host with an emulated Pico, slip ring and clock.
// Its recovery handling extends the archived RV2 host.
import {ObservationStore} from '../../V2-firmware-01/candidate/host/src/observations.mjs';
import {LineDecoder,parseTelemetry} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';
import {ControllerClock} from '../../V2-firmware-01/candidate/host/src/controller-clock.mjs';
import {OperatorControl} from '../../V2-tablet-ui-00/host/operator-control.mjs';
import {SerialWriter} from '../../V2-firmware-01/candidate/host/src/serial-writer.mjs';

// Virtual objects around the parked car, by bearing from the car's nose (degrees clockwise).
export const SCENE=[{name:'car',bearing:20,size:.30},{name:'person',bearing:95,size:.12},{name:'bicycle',bearing:200,size:.16},{name:'truck',bearing:310,size:.42}];
const CAMERA_FOV=66;   // ASSUMED horizontal field of view; same value the station service assumes

export class HostBridge {
  constructor(bench){
    this.bench=bench;
    this.now=()=>1000+Math.floor(bench.board.nanos/1e6);
    this.store=new ObservationStore(this.now);
    this.control=new OperatorControl({store:this.store,clock:this.now});
    this.attached=false;this.camera=true;this.cameraSequence=0;this.next={tick:0,probe:0,camera:0};
    this.cameraSource='SIM_CAMERA_'+Math.random().toString(36).slice(2,8);
  }
  attach(){
    if(this.attached)return;
    const {bench,control,store,now}=this;
    const clock=this.clock=new ControllerClock(now);
    const lines=new LineDecoder(line=>{
      if(clock.reply(line))return;
      if(control.acknowledgement(line))return;
      try{const data=parseTelemetry(line),at=clock.sampledAt(data);if(at!==null&&store.ingestController(data,at))control.telemetry(data);}catch{/* noise cannot update state */}
    });
    const write=(fd,buffer,offset,length,position,done)=>{bench.hostToPico(buffer.subarray(offset,offset+length));done(null,length);};
    this.writer=new SerialWriter(1,{write,clock:now,onError:()=>this.detach()});
    control.attach((line,expires)=>this.writer.send(line,expires),clock);
    bench.fromPico=byte=>lines.push([byte]);
    this.attached=true;this.next.probe=0;
  }
  detach(){
    if(!this.attached)return;
    this.writer?.close();this.control.detach();this.bench.fromPico=null;this.attached=false;
  }
  /** Runs the host's periodic work; call at least every 10 ms of simulation time. */
  service(){
    const now=this.now(),n=this.next;
    if(this.attached){
      if(now>=n.tick){n.tick=now+50;this.control.tick();}
      if(now>=n.probe){n.probe=now+500;this.writer.send(this.clock.probe()).catch(()=>{});}
    }
    if(this.camera&&now>=n.camera){n.camera=now+200;this.store.ingestCamera(Buffer.from(JSON.stringify(this.cameraFrame(now))));}
  }
  cameraFrame(now){
    const heading=this.bench.head.deg,detections=[];
    for(const o of SCENE){
      let off=((o.bearing-heading)%360+540)%360-180;
      if(Math.abs(off)>CAMERA_FOV/2)continue;
      const w=Math.round(1280*o.size),h=Math.round(w*.8),cx=640+off/(CAMERA_FOV/2)*640;
      const x=Math.max(0,Math.min(1280-w,Math.round(cx-w/2)));
      detections.push({name:o.name,confidence:.9,x,y:Math.round(360-h/2),w,h});
    }
    return {schema:1,source:this.cameraSource,sequence:this.cameraSequence++,published_mono_ms:now,width:1280,height:720,inference_valid:true,detections};
  }
}
