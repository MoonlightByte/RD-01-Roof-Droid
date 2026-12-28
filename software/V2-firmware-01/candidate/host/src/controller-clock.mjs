import { randomBytes } from 'node:crypto';
import { decodeLine, encodeLine } from './serial-protocol.mjs';

// Round-trip freshness proof. Receiving CRC-valid buffered UART data is insufficient.
// Q/R queries never arm motors, refresh motion heartbeats, or issue movement commands.
export class ControllerClock {
  constructor(clock, nonce=()=>randomBytes(8).toString('hex')) {
    this.clock=clock;this.nonce=nonce;this.pending=null;this.proof=null;
  }
  probe() {
    const nonce=this.nonce();
    if(!/^[a-f0-9]{16}$/.test(nonce))throw Error('clock nonce');
    this.pending={nonce,sent:this.clock()};
    return encodeLine(['RV2','Q',nonce]);
  }
  reply(line) {
    try {
      const p=decodeLine(line), now=this.clock(), pending=this.pending;
      if(p.length!==5 || p[1]!=='R' || !/^[a-fA-F0-9]{8}$/.test(p[2]) ||
        !pending || p[3]!==pending.nonce || !/^\d+$/.test(p[4])) return false;
      const uptime=Number(p[4]), rtt=now-pending.sent;
      if(!Number.isSafeInteger(uptime)||uptime<0||rtt<0||rtt>250)return false;
      this.proof={boot:p[2].toLowerCase(),at:now,offset:(pending.sent+now)/2-uptime,uncertainty:rtt/2};
      this.pending=null;return true;
    }catch{return false;}
  }
  sampledAt(telemetry) {
    const now=this.clock(), p=this.proof;
    if(!p || now-p.at>1000 || now<p.at || telemetry.boot.toLowerCase()!==p.boot ||
      !Number.isSafeInteger(telemetry.uptime_ms)||telemetry.uptime_ms<0)return null;
    const estimated=p.offset+telemetry.uptime_ms;
    const age=now-estimated;
    if(age< -p.uncertainty-30 || age>350+p.uncertainty)return null;
    // Conservative timestamp uses the oldest plausible acquisition time.
    return Math.min(now,estimated-p.uncertainty);
  }
  commandDeadline(boot) {
    const now=this.clock(),p=this.proof;
    if(!p || p.boot!==boot || now<p.at || now-p.at>1000)return null;
    // 300ms plus <=125ms clock uncertainty stays inside the MCU's 500ms window.
    const deadline=Math.floor(now-p.offset+300);
    return Number.isSafeInteger(deadline)&&deadline>=0?deadline:null;
  }
}
