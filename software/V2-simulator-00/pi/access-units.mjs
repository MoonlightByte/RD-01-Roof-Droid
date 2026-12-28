// H.264 for the native tablet viewer: cuts the encoder's Annex-B byte stream into
// access units (one coded picture each) and frames each as an RD01 video packet.
// Nothing is decoded and nothing is re-encoded. No dependencies.
//
// Packet = 16-byte header + one access unit, all big-endian:
//   0  u32 size      payload bytes; 0 is a keep-alive sent while the encoder starts
//   4  u32 sequence  access units since the encoder started; a jump means units were dropped
//   8  u32 sent      Pi monotonic milliseconds, low 32 bits (the clock /api/video already uses)
//  12  u8  flags     bit 0 KEY: starts a picture that needs nothing before it (SPS + PPS + IDR)
//                    bit 1 GAP: units before this one were dropped on the Pi
//  13  u8  version   1
//  14  u16 reserved  0
export const VERSION=1,HEADER=16,KEY=1,GAP=2,MAX_UNIT=1<<20;
const START=Buffer.from([0,0,1]),EMPTY=Buffer.alloc(0);
function zeros(data,end){for(let i=0;i<end;i++)if(data[i])return false;return true;}

export function packet(unit,{sequence,key=false,gap=false},sent){
  const out=Buffer.allocUnsafe(HEADER+unit.length);
  out.writeUInt32BE(unit.length,0);
  out.writeUInt32BE(sequence>>>0,4);
  out.writeUInt32BE(sent>>>0,8);
  out[12]=(key?KEY:0)|(gap?GAP:0);out[13]=VERSION;out[14]=out[15]=0;
  unit.copy(out,HEADER);
  return out;
}
export const keepAlive=sent=>packet(EMPTY,{sequence:0},sent);

// A picture's last slice has no end marker. With the encoder flushing every picture, a short
// silence on the pipe is the end of the picture, so nothing waits for the next one (50 ms at
// 20 pictures a second). If more of the same picture arrives after a cut, that picture was
// sent short: later units are held back until the next KEY unit, and the gap is flagged.
export class AccessUnits{
  constructor(onUnit,{idleMs=6,setTimer=setTimeout,clearTimer=clearTimeout}={}){
    Object.assign(this,{onUnit,idleMs,setTimer,clearTimer});
    this.data=EMPTY;this.scan=0;this.sequence=0;
    this.vcl=this.idr=this.sps=this.pps=false;   // what the unit being collected holds so far
    this.open=false;      // a start code has been seen; bytes before the first one are not video
    this.cut=false;       // the last unit ended on the idle timer
    this.lost=false;      // dropping until a KEY unit
    this.timer=null;
    this.stats={units:0,keys:0,dropped:0,truncated:0,oversize:0};
  }
  push(chunk){
    if(this.timer!==null){this.clearTimer(this.timer);this.timer=null;}
    let resumed=this.cut,waiting=false;this.cut=false;
    this.data=this.data.length?Buffer.concat([this.data,chunk]):chunk;
    for(;;){
      const at=this.data.indexOf(START,this.scan);
      if(at<0){this.scan=Math.max(this.scan,this.data.length-2);break;}
      // The unit type, and for a slice its first byte, decide where this unit belongs.
      if(at+3>=this.data.length){this.scan=at;waiting=true;break;}
      const type=this.data[at+3]&31,slice=type===1||type===5;
      if(slice&&at+4>=this.data.length){this.scan=at;waiting=true;break;}
      const first=slice&&(this.data[at+4]&0x80)!==0;            // first_mb_in_slice is 0
      let begin=at>0&&this.data[at-1]===0?at-1:at;               // four-byte start code
      if(!this.open||resumed){
        // After a cut the stream must go on with the start of a new picture.
        if(resumed&&(!zeros(this.data,begin)||slice&&!first)){this.stats.truncated++;this.lost=true;}
        if(begin>0){this.data=this.data.subarray(begin);begin=0;}
        this.open=true;resumed=false;
      }else if(this.vcl&&(slice?first:type>=6&&type<=9||type>=14&&type<=18)){
        this.#emit(this.data.subarray(0,begin));
        this.data=this.data.subarray(begin);begin=0;
      }
      if(type===5)this.vcl=this.idr=true;
      else if(type===1)this.vcl=true;
      else if(type===7)this.sps=true;
      else if(type===8)this.pps=true;
      this.scan=begin+(this.data[begin+2]===1?3:4);
    }
    if(resumed){
      if(!waiting&&!zeros(this.data,this.data.length)){
        // No start code, and not the zeros that lead into one: the tail of the picture that was cut.
        this.stats.truncated++;this.lost=true;this.data=EMPTY;this.scan=0;return;
      }
      this.cut=true;                                            // too little to tell; decide on the next bytes
    }
    if(this.data.length>MAX_UNIT){
      this.stats.oversize++;this.lost=true;this.open=false;
      this.data=EMPTY;this.scan=0;this.vcl=this.idr=this.sps=this.pps=false;
      return;
    }
    if(this.vcl)this.timer=this.setTimer(()=>this.#idle(),this.idleMs);
  }
  #idle(){
    this.timer=null;
    if(!this.vcl)return;
    this.#emit(this.data);
    this.data=EMPTY;this.scan=0;this.cut=true;
  }
  #emit(unit){
    const key=this.idr&&this.sps&&this.pps,sequence=this.sequence++;
    this.vcl=this.idr=this.sps=this.pps=false;
    if(this.lost&&!key){this.stats.dropped++;return;}
    const gap=this.lost;this.lost=false;
    this.stats.units++;if(key)this.stats.keys++;
    this.onUnit(unit,{sequence,key,gap});
  }
  close(){if(this.timer!==null){this.clearTimer(this.timer);this.timer=null;}}
}

// The other end of packet(): used by the station relay and by tests.
export class Packets{
  constructor(onPacket){this.onPacket=onPacket;this.data=EMPTY;}
  push(chunk){
    this.data=this.data.length?Buffer.concat([this.data,chunk]):chunk;
    while(this.data.length>=HEADER){
      const size=this.data.readUInt32BE(0);
      if(size>MAX_UNIT||this.data[13]!==VERSION||this.data[14]||this.data[15]||this.data[12]&~(KEY|GAP))
        throw Error('Unrecognized video packet');
      if(this.data.length<HEADER+size)return;
      const bytes=this.data.subarray(0,HEADER+size);
      this.data=this.data.subarray(HEADER+size);
      this.onPacket({size,sequence:bytes.readUInt32BE(4),sent:bytes.readUInt32BE(8),
        key:(bytes[12]&KEY)!==0,gap:(bytes[12]&GAP)!==0,bytes});
    }
  }
}
