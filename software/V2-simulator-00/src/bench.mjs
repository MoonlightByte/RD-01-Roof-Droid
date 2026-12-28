// Virtual bench: the emulated Pico plus models of everything wired to it.
//   TMC2209 driver (single-wire UART, registers, STEP/DIR/EN)  -> stepper -> 121:20 gear -> head
//   DRV5033 Hall switch + magnet on the head                     -> GP13 (active low)
//   lamp MOSFET on GP17, slip-ring serial link on GP0/GP1
// The chip is emulated instruction by instruction. The models below are written from
// datasheets and the project's electrical packets; every default marked ASSUMED is a
// placeholder that only a measurement on the real parts can replace.
// SIMULATION ONLY - not evidence of any physical behaviour.
import {PicoBoard} from './pico.mjs';

export const PINS={pi_tx:0,pi_rx:1,step:2,dir:3,tmc_tx:4,tmc_rx:5,enn:6,home:13,lamp:17,led:25};
const GEAR={ring:121,pinion:20,fullSteps:200};
const MICRO_PER_HEAD_TURN=GEAR.fullSteps*256*GEAR.ring/GEAR.pinion;   // in 1/256 microsteps
const wrap360=x=>((x%360)+360)%360;

function tmcCrc(bytes,n){let c=0;for(let i=0;i<n;i++){let x=bytes[i];for(let j=0;j<8;j++){c=(((c>>7)^(x&1))?((c<<1)^7):(c<<1))&255;x>>=1;}}return c;}

class Tmc2209 {
  constructor(bench){this.bench=bench;this.powerOn();}
  powerOn(){
    this.reg=new Map([[0x00,0x00000101],[0x01,0x00000001],[0x02,0],[0x10,0x00001f10],[0x6c,0x10000053],[0x70,0xc10d0024]]);
    this.releaseAt=0;this.ignoreUntilIdle=false;
    this.timing={requests:0,collisions:0,minReplyGapUs:Infinity};
    this.lastReplyEnd=null;
    this.buffer=[];this.lastByteNanos=0;this.lastStepNanos=-1e12;this.microPosition=0;this.stepsSeen=0;this.stepsLost=0;
  }
  get mres(){return (this.reg.get(0x6c)>>>24)&15;}
  /** 1/256 microsteps moved per STEP pulse. MS1/MS2 are tied low on the carrier: 8 microsteps. */
  get quantum(){const pinSelected=!((this.reg.get(0x00)>>>7)&1);return pinSelected?32:1<<this.mres;}
  get irun(){return (this.reg.get(0x10)>>>8)&31;}
  get ihold(){return this.reg.get(0x10)&31;}
  get vsense(){return (this.reg.get(0x6c)>>>17)&1;}
  milliamps(cs){return Math.round((cs+1)/32*(this.vsense?0.180:0.325)/(0.110+0.020)/Math.SQRT2*1000);}
  get standstill(){return this.bench.board.nanos-this.lastStepNanos>87e6;}   // 2^20 clocks at 12 MHz
  drvStatus(){
    const f=this.bench.faults,enabled=this.bench.driverEnabled;
    const cs=enabled?(this.standstill?this.ihold:this.irun):0;
    return ((f.driverOvertempWarning||f.driverOvertemp)?1:0)|(f.driverOvertemp?2:0)|
      (f.motorUnplugged&&enabled&&!this.standstill?0xc0:0)|(cs<<16)|(1<<30)|(this.standstill?0x80000000:0);
  }
  read(register){
    if(register===0x06)return 0x21000040|(this.bench.driverEnabled?0:1);          // IOIN, version 0x21
    if(register===0x6f)return this.drvStatus()>>>0;
    if(register===0x41)return this.standstill?0:Math.max(0,Math.round(260-200*this.bench.loadFraction()));  // SG_RESULT, advisory
    if(register===0x6a)return (this.microPosition>>>0)&1023;
    if([0x00,0x01,0x02,0x6c,0x70].includes(register))return this.reg.get(register)>>>0;
    return 0;                                                                     // write-only registers read as zero
  }
  /** A byte arrives on PDN_UART from the Pico. */
  feed(byte){
    const bench=this.bench,board=bench.board,now=board.nanos,bit=board.uart[1].byteNanos()/10;
    // feed runs at byte END. A driver still driving PDN_UART high can mask
    // the next start bit. Discard the whole early frame, including any
    // apparent sync in its payload. Require 12 idle bits after the error.
    const start=now-10*bit;
    if(now-this.lastByteNanos>63*bit)this.buffer=[];
    if(this.ignoreUntilIdle && start-this.lastByteNanos>=12*bit)this.ignoreUntilIdle=false;
    this.lastByteNanos=now;
    if(!bench.driverPowered||this.ignoreUntilIdle)return;
    if(!this.buffer.length && (byte&15)===5){
      this.timing.requests++;
      if(this.lastReplyEnd!==null){
        const gap=(start-this.lastReplyEnd)/1000;
        this.timing.minReplyGapUs=Math.min(this.timing.minReplyGapUs,gap);
        this.lastReplyEnd=null;
      }
      if(bench.enforceRelease && start<this.releaseAt){
        this.timing.collisions++;
        this.ignoreUntilIdle=true;
        return;
      }
    }
    const b=this.buffer;b.push(byte);
    while(b.length&&(b[0]&15)!==5)b.shift();
    if(b.length<3)return;
    const need=(b[2]&0x80)?8:4;if(b.length<need)return;
    const frame=b.splice(0,need);
    if(tmcCrc(frame,need-1)!==frame[need-1]||frame[1]!==0)return;
    const register=frame[2]&127;
    if(need===8){
      const value=((frame[3]<<24)|(frame[4]<<16)|(frame[5]<<8)|frame[6])>>>0;
      if(register===0x01)this.reg.set(1,this.reg.get(1)&~value);else this.reg.set(register,value);
      this.reg.set(0x02,(this.reg.get(0x02)+1)&255);
      bench.log('tmc',`write reg 0x${register.toString(16)} = 0x${value.toString(16).padStart(8,'0')}`);
      return;
    }
    const value=this.read(register),reply=[5,0xff,register,value>>>24,(value>>>16)&255,(value>>>8)&255,value&255,0];
    reply[7]=tmcCrc(reply,7);
    // SENDDELAY default: reply starts 8 bit times after the request ends.
    this.lastReplyEnd=now+(8+reply.length*10)*bit;
    this.releaseAt=this.lastReplyEnd+4*bit;
    reply.forEach((x,j)=>bench.after(8*bit+(j+1)*10*bit,()=>{if(bench.driverPowered&&!bench.faults.driverUartCut)board.uart[1].receive(x);}));
  }
}

export class Bench {
  constructor({bootrom,uf2,saved=null,enforceRelease=true}){
    this.enforceRelease=enforceRelease;
    this.params={
      dirHighIsClockwise:true,        // ASSUMED: motor wiring and gear mesh sense are not yet built
      backlashDeg:0.3,                // ASSUMED: printed 121:20 gear lash at the head
      hall:{magnetAtDeg:0,peakMilliTesla:40,operateMilliTesla:6.9,releaseMilliTesla:3.5,radiusMm:38.95,effectiveGapMm:3.0,filterDelayUs:150},
      // ^ DRV5033AJ limits are operate 3..12 mT, release 1..5 mT. Peak field, effective gap and filter delay are ASSUMED.
      headTorqueLimitNm:0.527,        // planning value at 500 mA from electrical/V2-K122-drive38, not measured
      linkLatencyMs:2,                // ASSUMED: host-side scheduling delay on the Pi Zero 2 W
    };
    this.faults={hallWire:'ok',driverPower:true,driverUartCut:false,driverOvertempWarning:false,driverOvertemp:false,
      motorUnplugged:false,jam:false,dragNm:0,linkCut:false,linkErrorRate:0};
    this.head={commandDeg:saved?.headDeg??137,deg:saved?.headDeg??137,slipDeg:0};
    this.hall={active:false,pin:true,field:0,edges:0};
    this.events=[];this.traffic=[];this.fromPico=null;this.linkRxLine='';this.linkTxEnd=0;this.stats={linkDropped:0,linkCorrupted:0};
    this.tmc=new Tmc2209(this);
    this.board=new PicoBoard({bootrom,uf2});
    if(saved?.journal)this.board.loadJournal(Uint8Array.from(Buffer.from(saved.journal,'base64')));
    this.board.onReset=reason=>this.wire(reason);
    this.board.flashChanged=()=>{this.flashDirty=true;};
    this.board.reset('power-on');
  }
  get driverPowered(){return this.faults.driverPower;}
  get driverEnabled(){return this.driverPowered&&this.board.powered&&this.board.pin(PINS.enn)===false;}
  loadFraction(){return Math.min(1,this.faults.dragNm/this.params.headTorqueLimitNm);}
  after(nanos,fn){this.board.clock.createAlarm(fn).schedule(Math.max(1,nanos));}
  log(kind,text){this.events.push({t:Math.round(this.board.nanos/1e6),kind,text});if(this.events.length>400)this.events.splice(0,100);}

  /** Connects the models to a freshly reset chip. */
  wire(reason){
    this.log('board',reason==='power-off'?'Pico power removed':`Pico reset: ${reason}`);
    if(reason==='power-off')return;
    if(reason==='power-on')this.tmc.powerOn();        // a watchdog reset leaves the driver configured
    const mcu=this.board.mcu;let lastStep=false;
    mcu.gpio[PINS.step].addListener(()=>{
      const level=this.board.pin(PINS.step)===true;
      if(level&&!lastStep)this.stepPulse();
      lastStep=level;
    });
    this.board.uartWires[1]=byte=>{if(!this.faults.driverUartCut)this.board.uart[1].receive(byte);this.tmc.feed(byte);};   // single-wire echo
    this.board.uartWires[0]=byte=>this.picoToHost(byte);
    this.updateHall(true);
  }

  stepPulse(){
    const tmc=this.tmc;tmc.stepsSeen++;
    if(!this.driverEnabled)return;
    tmc.lastStepNanos=this.board.nanos;
    if(this.faults.motorUnplugged||this.faults.jam||this.faults.dragNm>this.params.headTorqueLimitNm){tmc.stepsLost++;return;}
    const dirHigh=this.board.pin(PINS.dir)===true,sign=(dirHigh===this.params.dirHighIsClockwise)?1:-1;
    tmc.microPosition+=sign*tmc.quantum;
    this.head.commandDeg+=sign*tmc.quantum*360/MICRO_PER_HEAD_TURN;
    this.followGear();
  }
  followGear(){
    const h=this.head,half=this.params.backlashDeg/2,target=h.commandDeg+h.slipDeg;
    if(h.deg<target-half)h.deg=target-half;else if(h.deg>target+half)h.deg=target+half;
    this.updateHall(false);
  }
  /** Moves the head without the motor knowing (pinion skips teeth, or the idle head is pushed). */
  slip(degrees){this.head.slipDeg+=degrees;this.head.deg+=degrees;this.log('inject',`head slipped ${degrees} deg`);this.updateHall(false);}
  setHead(degrees){this.head.slipDeg+=degrees-this.head.deg;this.head.deg=degrees;this.updateHall(false);}

  hallField(){
    const p=this.params.hall;let delta=wrap360(this.head.deg-p.magnetAtDeg);if(delta>180)delta-=360;
    const lateral=p.radiusMm*delta*Math.PI/180,ratio=lateral/p.effectiveGapMm;
    return p.peakMilliTesla/Math.pow(1+ratio*ratio,1.5);
  }
  updateHall(force){
    const p=this.params.hall,h=this.hall;h.field=this.hallField();
    if(!h.active&&h.field>=p.operateMilliTesla)h.active=true;
    else if(h.active&&h.field<=p.releaseMilliTesla)h.active=false;
    // Open-drain output, active low. A broken wire reads HIGH through the pull-up; a short reads LOW.
    const wire=this.faults.hallWire,level=wire==='open'?true:wire==='short'?false:!h.active;
    if(level===h.pin&&!force)return;
    const apply=()=>{if(this.board.powered)this.board.mcu.gpio[PINS.home].setInputValue(level);};
    if(force){h.pin=level;apply();return;}
    h.pin=level;h.edges++;this.log('hall',`HOME_IN ${level?'HIGH (no magnet)':'LOW (magnet)'} at head ${wrap360(this.head.deg).toFixed(2)} deg`);
    this.after(p.filterDelayUs*1000,apply);
  }
  setFault(name,value){
    if(!(name in this.faults))throw Error('Unknown fault');
    this.faults[name]=value;this.log('inject',`${name} = ${value}`);
    if(name==='hallWire')this.updateHall(false);
    if(name==='driverPower'&&value)this.tmc.powerOn();
  }

  // ---- slip-ring serial link -------------------------------------------------
  corrupt(byte){
    const f=this.faults;
    if(f.linkCut){this.stats.linkDropped++;return null;}
    if(f.linkErrorRate>0&&Math.random()<f.linkErrorRate){this.stats.linkCorrupted++;return byte^(1<<Math.floor(Math.random()*8));}
    return byte;
  }
  picoToHost(byte){
    if(byte===10){this.trace('pico',this.linkRxLine);this.linkRxLine='';}else if(this.linkRxLine.length<200)this.linkRxLine+=String.fromCharCode(byte);
    const wire=this.corrupt(byte);if(wire===null)return;
    this.after(this.params.linkLatencyMs*1e6,()=>this.fromPico?.(wire));
  }
  /** Host writes a frame; bytes reach the Pico RX pin one byte time apart. */
  hostToPico(buffer){
    const board=this.board,byteNs=board.uart[0].byteNanos();
    let at=Math.max(board.nanos,this.linkTxEnd);
    this.trace('host',Buffer.from(buffer).toString('latin1').trim());
    for(const raw of buffer){
      at+=byteNs;const wire=this.corrupt(raw);if(wire===null)continue;
      this.after(at-board.nanos,()=>board.uart[0].receive(wire));
    }
    this.linkTxEnd=at;
  }
  trace(from,line){
    if(!line)return;
    const kind=line.split('|')[1];
    if(kind==='T'&&from==='pico'){this.lastTelemetryLine=line;return;}
    if(kind==='Q'||kind==='R')return;
    this.traffic.push({t:Math.round(this.board.nanos/1e6),from,line});if(this.traffic.length>200)this.traffic.splice(0,50);
  }

  saved(){return {headDeg:wrap360(this.head.deg),journal:Buffer.from(this.board.journal()).toString('base64')};}
  snapshot(){
    const b=this.board,t=this.tmc,pin=n=>b.powered?b.pin(n):null;
    return {
      sim_ms:Math.round(b.nanos/1e6),powered:b.powered,resets:b.resets.slice(-5),
      head:{deg:wrap360(this.head.deg),command_deg:wrap360(this.head.commandDeg),slip_deg:this.head.slipDeg},
      hall:{field_mT:this.hall.field,active:this.hall.active,pin_high:this.hall.pin,edges:this.hall.edges},
      pins:{step:pin(PINS.step),dir:pin(PINS.dir),enn:pin(PINS.enn),lamp:pin(PINS.lamp),led:pin(PINS.led),home:this.hall.pin},
      lamp_on:pin(PINS.lamp)===true,
      driver:{powered:this.driverPowered,enabled:this.driverEnabled,standstill:t.standstill,microsteps:256/t.quantum,
        run_ma:t.milliamps(t.irun),hold_ma:t.milliamps(t.ihold),ifcnt:t.reg.get(2),gconf:t.reg.get(0),chopconf:t.reg.get(0x6c),
        drv_status:t.drvStatus()>>>0,steps_seen:t.stepsSeen,steps_lost:t.stepsLost,
        phase_ma:!this.driverEnabled?0:t.milliamps(t.standstill?t.ihold:t.irun)},
      chip:{temperature_c:b.adcTemperatureC,flash:b.qspi.stats,uart0_overruns:b.uart[0].overruns,uart1_overruns:b.uart[1].overruns},
      link:this.stats,faults:this.faults,params:this.params,telemetry_line:this.lastTelemetryLine??null,
    };
  }
}
