// Page 7 is cached by the Pico. SG_RESULT is a raw low-speed indication,
// never measured torque, supply current, or a motion interlock.
export function driverSample(cfg,f,moving,at){
  const raw=f.DRV_STATUS_cached;
  if(!Number.isInteger(raw)||raw<0||raw>0xffffffff||cfg.microsteps!==8||
     cfg.run_ma_requested!==500||cfg.hold_ma_requested!==300||
     cfg.rsense_milliohm_declared!==110||cfg.stealthchop!==1)throw Error('Unexpected driver configuration or status');
  const ok=!!f.driver_status_ok&&!f.communication_latched;
  const standstill=Boolean(raw&0x80000000);
  const stealth=Boolean(raw&0x40000000);
  const usable=moving&&ok&&!standstill&&stealth&&f.SG_available===1&&
    f.SG_age_ms>=0&&f.SG_age_ms<=300&&f.SG_RESULT>=0&&f.SG_RESULT<=1023;
  return {run_ma:cfg.run_ma_requested,hold_ma:cfg.hold_ma_requested,at_ms:at,
    raw,ok,standstill,stealth,cs:ok?(raw>>>16)&31:null,otpw:!!(raw&1),
    warnings:f.otpw_count,overtemp:!!(raw&2)||!!f.ot_latched,communication_fault:!!f.communication_latched,
    sg:usable?f.SG_RESULT:null,sg_age_ms:usable?f.SG_age_ms:null};
}
