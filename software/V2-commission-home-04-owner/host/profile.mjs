// Head degrees/second, degrees/second squared, optional raw SG floor.
export function settings({speed=8,rise=12,brake=12,floor=0,confirm=0}={}){
  if(![speed,rise,brake,floor,confirm].every(Number.isInteger)||
     speed<2||speed>18||rise<8||rise>12||brake<8||brake>12||
     !((floor===0&&confirm===0)||(floor>=1&&floor<=1023&&confirm>=1&&confirm<=5)))
    throw Error('Invalid motion profile');
  return {speed,rise,brake,floor,confirm};
}
export function sweepSteps(value){
  if(!Number.isFinite(value)||Math.abs(value)>720)throw Error('Invalid sweep travel');
  return Math.sign(value)*Math.round(Math.abs(value)*9680/360);
}
export function parseArgs(args){
  if(!args.length)return {target:null,profile:settings()};
  const relative=args[0]==='--sweep-degrees';
  if((!relative&&args[0]!=='--supervised-degrees')||args.length%2!==0||
     !/^-?\d+(?:\.\d+)?$/.test(args[1]))throw Error('Invalid motion request');
  const value=Number(args[1]);
  if(relative?sweepSteps(value)===0:value<0||value>=360)throw Error('Invalid angle');
  const opts={};
  for(let i=2;i<args.length;i+=2){
    const key=args[i].slice(2);
    if(!/^--(speed|rise|brake|floor|confirm)$/.test(args[i])||key in opts||
       !/^\d+$/.test(args[i+1]))throw Error('Unknown, duplicate or noninteger motion option');
    opts[key]=Number(args[i+1]);
  }
  return relative?{target:null,sweep:value,profile:settings({speed:6,rise:8,brake:8,...opts})}:
    {target:value,profile:settings(opts)};
}
export function checkCurrent(cfg){
  if(cfg.uart_address!==0||cfg.run_ma_requested!==500||cfg.hold_ma_requested!==300||
     cfg.irun_CS!==15||cfg.ihold_CS!==9||cfg.rsense_milliohm_declared!==110||
     cfg.microsteps!==8||cfg.stealthchop!==1)throw Error('Outside K120 drive profile');
}
