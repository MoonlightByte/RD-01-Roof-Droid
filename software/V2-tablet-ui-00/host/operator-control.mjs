// Keep the archived RV2 candidate intact. Use this controller for the
// tablet control path. The read-only Pi monitor never instantiates it.
import {OperatorControl as RV2Control} from '../../V2-firmware-01/candidate/host/src/operator-control.mjs';

function referenceLoss(c){
  return c?.state==='REFERENCE_FAULT' && c.faults.length===1 &&
    c.faults[0]==='reference' && !c.reference_valid && c.hall_ready && c.sensors_valid;
}

export class OperatorControl extends RV2Control {
  send(action,arg,operation){
    if(action==='ENABLE' && this.lease){
      const c=this.store.snapshot().controller;
      if(arg===0&&this.homeHint)arg=this.homeHint(c);
      if(referenceLoss(c)){
        // Bind this exception to one explicit recovery, never to a later lease.
        this.lease.recovery={boot:c.boot,prior:c.last_command_seq,enable:this.sequence+1};
      }
    }
    return super.send(action,arg,operation);
  }

  telemetry(c){
    const lease=this.lease, recovery=lease?.recovery;
    if(recovery){
      const request=this.pending.get(recovery.enable),now=this.clock();
      // A report already on the wire still describes the fault the operator
      // is recovering from. Leave it visible in ObservationStore. It cannot
      // acknowledge ENABLE, extend its deadline or authorize a heartbeat.
      if(this.sequence===recovery.enable && !lease.ready && now<lease.expires && request?.action==='ENABLE' &&
         now-request.sent<=400 && request.boot===c.boot && c.boot===recovery.boot &&
         c.last_command_seq===recovery.prior && referenceLoss(c) && !this.health()){
        return;
      }
      // Any change, including the controller observing ENABLE, closes the
      // exception. Normal fault, reboot and freshness handling applies.
      delete lease.recovery;
    }
    super.telemetry(c);
  }
}
