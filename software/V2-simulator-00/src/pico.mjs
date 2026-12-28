// Emulated Raspberry Pi Pico (RP2040) that runs the unmodified firmware image.
// The CPU, boot ROM, timers, GPIO, UART registers, ADC, PWM and watchdog come from rp2040js.
// This file adds the parts rp2040js leaves out and that the RD01 firmware depends on:
//   - a W25Q16-class QSPI flash chip that really erases and programs (commissioning journal)
//   - UART transmit/receive timing at the programmed baud rate, with 32-byte FIFOs
//   - the ring-oscillator random bit (boot identifier)
//   - watchdog and power-cycle resets that keep flash contents
// SIMULATION ONLY. Nothing here has been compared against a physical Pico.
import {RP2040} from 'rp2040js';

const FLASH_BYTES=2*1024*1024;              // Pico: W25Q16JV, 2 MB
const KB=1024;

/** SPI NOR flash behind the SSI block. Handles the command frames the boot ROM sends
 *  while the chip-select line is forced through IO_QSPI (flash_range_erase / _program). */
class QspiFlash {
  constructor(board){this.board=board;this.cs=false;this.frame=[];this.wel=false;this.busyUntil=0;this.rx=[];this.stats={erases:0,programs:0};}
  get busy(){return this.board.clock.nanos<this.busyUntil;}
  select(low){
    if(low===this.cs)return;
    this.cs=low;
    if(low){this.frame=[];this.rx=[];return;}
    this.finish();
  }
  /** One byte clocked in; returns the byte clocked out at the same time. */
  transfer(byte){
    const f=this.frame;f.push(byte&255);const cmd=f[0],n=f.length;
    if(cmd===0x05&&n>1)return (this.busy?1:0)|(this.wel?2:0);            // status register 1
    if(cmd===0x35&&n>1)return 0x02;                                        // status register 2: QE set
    if(cmd===0x9f&&n>1)return [0xef,0x40,0x15][Math.min(n-2,2)];          // JEDEC id W25Q16
    if(cmd===0x03&&n>4){const a=((f[1]<<16)|(f[2]<<8)|f[3])+(n-5);return this.board.flash[a%FLASH_BYTES];}
    return 0xff;
  }
  finish(){
    const f=this.frame,cmd=f[0],flash=this.board.flash,t=this.board.flashTiming;
    if(cmd===undefined||this.busy)return;
    if(cmd===0x06){this.wel=true;return;}
    if(cmd===0x04){this.wel=false;return;}
    const address=(f[1]<<16)|(f[2]<<8)|f[3];
    if((cmd===0x20||cmd===0xd8||cmd===0x52)&&f.length===4&&this.wel){
      const size=cmd===0x20?4*KB:cmd===0x52?32*KB:64*KB,base=address-(address%size);
      if(base+size<=FLASH_BYTES)flash.fill(0xff,base,base+size);
      this.busyUntil=this.board.clock.nanos+(cmd===0x20?t.sectorEraseMs:cmd===0x52?t.sectorEraseMs*3:t.sectorEraseMs*4)*1e6;
      this.wel=false;this.stats.erases++;this.board.flashChanged?.();
    }else if(cmd===0x02&&f.length>4&&this.wel){
      const data=f.slice(4),page=address-(address%256);
      // NOR programming can only clear bits, and wraps inside the 256-byte page.
      for(let j=0;j<data.length;j++){const at=page+((address+j)%256);if(at<FLASH_BYTES)flash[at]&=data[j];}
      this.busyUntil=this.board.clock.nanos+t.pageProgramMs*1e6;
      this.wel=false;this.stats.programs++;this.board.flashChanged?.();
    }
  }
}

export class PicoBoard {
  /** @param {{bootrom:Uint8Array, uf2:Uint8Array, flashImage?:Uint8Array}} images */
  constructor({bootrom,uf2,flashImage=null}){
    this.bootrom=new Uint32Array(bootrom.buffer.slice(bootrom.byteOffset,bootrom.byteOffset+bootrom.length));
    this.firmware=PicoBoard.flashFromUf2(uf2);
    this.persistent=flashImage?Uint8Array.from(flashImage):this.firmware.slice();
    this.flashTiming={sectorEraseMs:45,pageProgramMs:0.7};   // W25Q16JV typical; max is 400 / 3
    this.adcTemperatureC=27;
    this.warnings=new Map();this.resets=[];this.epochNanos=0;
    this.uartWires=[null,null];this.pinListeners=[];this.onReset=null;
    this.powered=true;
    this.build('power-on');
  }
  static flashFromUf2(uf2){
    const image=new Uint8Array(FLASH_BYTES).fill(0xff);
    for(let o=0;o+512<=uf2.length;o+=512){
      const v=new DataView(uf2.buffer,uf2.byteOffset+o,512);
      if(v.getUint32(0,true)!==0x0a324655||v.getUint32(4,true)!==0x9e5d5157)throw Error('Not a UF2 image');
      const address=v.getUint32(12,true)-0x10000000,size=v.getUint32(16,true);
      if(address<0||address+size>FLASH_BYTES)throw Error('UF2 block outside 2 MB flash');
      image.set(uf2.subarray(o+32,o+32+size),address);
    }
    return image;
  }
  get clock(){return this.mcu.clock;}
  /** Nanoseconds since the simulation started; continues across resets. */
  get nanos(){return this.epochNanos+this.mcu.clock.nanos;}
  get flash(){return this.mcu.flash;}

  build(reason){
    const previous=this.mcu;
    if(previous){this.epochNanos+=previous.clock.nanos;this.persistent=previous.flash.slice(0,FLASH_BYTES);}
    const mcu=this.mcu=new RP2040();
    const count=(k)=>this.warnings.set(k,(this.warnings.get(k)??0)+1);
    mcu.logger={debug(){},info(){},warn:(c,m)=>count(`${c}: ${m}`),error:(c,m)=>count(`ERROR ${c}: ${m}`)};
    mcu.loadBootrom(this.bootrom);
    mcu.flash.set(this.persistent);
    this.qspi=new QspiFlash(this);
    this.patchFlashInterface(mcu);
    this.patchRosc(mcu);
    this.uart=[this.patchUart(mcu.uart[0],0),this.patchUart(mcu.uart[1],1)];
    mcu.adc.channelValues[4]=this.temperatureRaw();
    mcu.watchdog=mcu.peripherals[0x40058];
    mcu.watchdog.onWatchdogTrigger=()=>{mcu.watchdog.alarm.enable=false;mcu.watchdog.timer.enable=false;this.pendingReset='watchdog';};
    // Start at the boot ROM reset vector, as the silicon does; the ROM then loads boot2 from flash.
    mcu.core.SP=mcu.readUint32(0);mcu.core.PC=mcu.readUint32(4)&~1;
    // Pad reset values from the RP2040 datasheet (rp2040js starts with input disabled).
    for(const pin of mcu.gpio)pin.padValue=0x56;
    [0x56,0x5a,0x52,0x52,0x52,0x52].forEach((v,j)=>{mcu.qspi[j].padValue=v;});
    mcu.qspi[1].setInputValue(!this.bootselHeld);   // BOOTSEL shares the flash chip-select pin
    this.resets.push({reason,at_ms:this.nanos/1e6});
    for(const attach of this.pinListeners)attach(mcu);
    this.onReset?.(reason);
  }
  temperatureRaw(){return Math.max(0,Math.min(4095,Math.round((0.706-(this.adcTemperatureC-27)*0.001721)/3.3*4096)));}
  setChipTemperature(c){this.adcTemperatureC=c;this.mcu.adc.channelValues[4]=this.temperatureRaw();}

  patchFlashInterface(mcu){
    const ssi=mcu.peripherals[0x18000],qspi=this.qspi,board=this;
    const read=ssi.readUint32.bind(ssi),write=ssi.writeUint32.bind(ssi);
    let forced=false;
    ssi.readUint32=offset=>{
      if(forced){
        if(offset===0x20)return 0;                       // TXFLR: bytes leave at once
        if(offset===0x24)return qspi.rx.length;          // RXFLR
        if(offset===0x60)return qspi.rx.length?qspi.rx.shift():0;
        if(offset===0x28)return 0x04|(qspi.rx.length?0x08:0)|0x02;
      }
      return read(offset);
    };
    ssi.writeUint32=(offset,value)=>{
      if(forced&&offset===0x60){qspi.rx.push(qspi.transfer(value));return;}
      if(offset===0x10)return;                           // SER: slave select, no state needed
      write(offset,value);
    };
    // IO_QSPI: only the SS pin override matters (boot ROM flash_cs_force).
    const regs=new Uint32Array(16);
    mcu.peripherals[0x40018]={
      readUint32:offset=>regs[(offset>>2)&15],
      writeUint32(offset,value){
        regs[(offset>>2)&15]=value;
        if(offset===0x0c){const over=(value>>>8)&3;forced=over>=2;qspi.select(over===2);if(over<2)qspi.select(false);}
      },
      writeUint32Atomic(offset,value,type){
        const old=regs[(offset>>2)&15];
        this.writeUint32(offset,type===1?old^value:type===2?old|value:type===3?old&~value:value);
      },
    };
    // XIP cache control lives at 0x14000000; flash reads here are never cached, so accept writes.
    const w32=mcu.writeUint32.bind(mcu),r32=mcu.readUint32.bind(mcu);
    mcu.writeUint32=(address,value)=>{if((address>>>0)>=0x14000000&&(address>>>0)<0x14000010)return;w32(address,value);};
    mcu.readUint32=address=>((address>>>0)>=0x14000000&&(address>>>0)<0x14000010)?0x00000002:r32(address);
    board.flashForced=()=>forced;
  }
  patchRosc(mcu){
    mcu.peripherals[0x40060]={
      readUint32:offset=>offset===0x18?0x80001000:offset===0x1c?(Math.random()<0.5?1:0):0,
      writeUint32(){},writeUint32Atomic(){},
    };
    mcu.peripherals[0x40064]={readUint32:()=>0x000010b1,writeUint32(){},writeUint32Atomic(){}};
  }

  /** Adds baud-rate timing and FIFO behaviour to an rp2040js UART. */
  patchUart(uart,index){
    const board=this,clock=this.mcu.clock;
    const state={uart,index,txPending:0,txQueue:[],overruns:0,rxBytes:0,txBytes:0,iflsRx:2};
    const byteNanos=()=>{const baud=uart.baudDivider?uart.baudRate:115200;return 10e9/baud;};
    state.byteNanos=byteNanos;
    const txAlarm=clock.createAlarm(()=>{
      const byte=state.txQueue.shift();state.txBytes++;
      if(state.txQueue.length)txAlarm.schedule(byteNanos());
      board.uartWires[index]?.(byte);
    });
    const rtAlarm=clock.createAlarm(()=>{if(!uart.rxFIFO.empty){uart.interruptStatus|=1<<4;uart.checkInterrupts();}});   // receive timeout, reported through the RX bit the emulator clears on read
    uart.onByte=byte=>{
      if(state.txQueue.length>=33)return;               // FIFO (32) plus the shift register
      state.txQueue.push(byte);
      if(state.txQueue.length===1)txAlarm.schedule(byteNanos());
    };
    Object.defineProperty(uart,'flags',{get(){
      const n=state.txQueue.length;
      return (uart.rxFIFO.full?1<<6:0)|(uart.rxFIFO.empty?1<<4:0)|(n<=1?1<<7:0)|(n>=33?1<<5:0)|(n?1<<3:0);
    }});
    const write=uart.writeUint32.bind(uart),read=uart.readUint32.bind(uart);
    uart.writeUint32=(offset,value)=>{
      if(offset===0x34){state.iflsRx=(value>>>3)&7;return;}   // UARTIFLS
      if(offset===0x48)return;                                 // UARTDMACR
      write(offset,value);
    };
    uart.readUint32=offset=>offset===0x34?(state.iflsRx<<3):offset===0x48?0:read(offset);
    /** A byte arrives on the RX pin (call at the time its stop bit ends). */
    state.receive=byte=>{
      if(!uart.enabled||!uart.rxEnabled)return;
      if(uart.rxFIFO.full){state.overruns++;return;}
      uart.rxFIFO.push(byte&255);state.rxBytes++;
      const threshold=[4,8,16,24,28][Math.min(state.iflsRx,4)];
      if(uart.rxFIFO.itemCount>=threshold){uart.interruptStatus|=1<<4;uart.checkInterrupts();}
      else rtAlarm.schedule(byteNanos()*3.2);          // receive timeout: 32 bit periods
    };
    return state;
  }

  /** Runs the processor until the given absolute simulation time (ns). */
  runTo(targetNanos){
    while(this.powered){
      const mcu=this.mcu,core=mcu.core,clock=mcu.clock,local=targetNanos-this.epochNanos;
      if(clock.nanos>=local)return;
      while(clock.nanos<local&&!this.pendingReset){
        if(core.waiting){
          const gap=clock.nanosToNextAlarm;
          if(gap<=0||clock.nanos+gap>local){clock.tick(local-clock.nanos);break;}
          clock.tick(gap);
        }else clock.tick(core.executeInstruction()*1e9/mcu.clkSys);
      }
      if(!this.pendingReset)return;
      const reason=this.pendingReset;this.pendingReset=null;this.build(reason);
    }
    if(!this.powered){const local=targetNanos-this.epochNanos;if(this.mcu.clock.nanos<local)this.mcu.clock.nanosCounter=local;}
  }
  reset(reason='run-pin reset'){this.pendingReset=null;this.build(reason);}
  setPower(on){
    if(on===this.powered)return;
    this.powered=on;
    if(on)this.build('power-on');
    else{this.persistent=this.mcu.flash.slice(0,FLASH_BYTES);this.onReset?.('power-off');}
  }
  /** Bytes of the two commissioning journal sectors (last 8 KiB of flash). */
  journal(){return this.mcu.flash.slice(FLASH_BYTES-2*4096,FLASH_BYTES);}
  eraseJournal(){this.mcu.flash.fill(0xff,FLASH_BYTES-2*4096,FLASH_BYTES);this.persistent=this.mcu.flash.slice(0,FLASH_BYTES);}
  loadJournal(bytes){if(bytes?.length===2*4096){this.mcu.flash.set(bytes,FLASH_BYTES-2*4096);this.persistent=this.mcu.flash.slice(0,FLASH_BYTES);}}
  /** Level driven on an output pin, or null when the pin is not driven. */
  pin(n){const p=this.mcu.gpio[n];return p.outputEnable?p.outputValue:null;}
}
