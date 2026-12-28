// Optional RP2040js smoke check. Start after ROM/boot2, with XIP already mapped.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {Simulator} = require('rp2040js');
const [rom,dir] = process.argv.slice(2);
const source = fs.readFileSync(rom);
assert.equal(crypto.createHash('sha256').update(source).digest('hex'),'99f8a1f813ce3aa9415884de3fb6c5b962d3c6fa0394b05413ad3c7b3c39ec62');
const words = source.toString().split('new Uint32Array([')[1].split(']')[0].match(/0x[0-9a-f]{8}/g).map(Number);
assert.equal(words.length,4096);
const factory=fs.readFileSync(dir+'/first-install-1.uf2');
const update=fs.readFileSync(dir+'/motion09-2.rdu');
for (const mode of ['first','upgraded','damaged']){
  const {rp2040: chip,clock}=new Simulator();
  const c=chip.core;
  chip.loadBootrom(new Uint32Array(words));
  const flash=chip.flash;
  for(let i=0;i<factory.length;i+=512)
    flash.set(factory.subarray(i+32,i+288),factory.readUInt32LE(i+12)-0x10000000);
  if(mode!=='first'){
    const b=update.subarray(256+update.readUInt32LE(16));
    const desc=b.subarray(0,256);
    flash.set(b.subarray(256),0xe0000);
    flash.set(desc,0x19f000);
    flash.set(desc,0x1fd000);
    flash.set(desc.map(byte=>255-byte),0x1fd100);
    if(mode==='damaged') flash[0xe0500]^=1;
  }
  const expected = mode==='upgraded'?0xe0000:0x20000;
  const vector=0x10000100+expected;
  const reset=chip.flashView.getUint32(expected+260,true)-1;
  c.VTOR=0x10000100;
  c.SP=chip.flashView.getUint32(256,true);
  c.PC=chip.flashView.getUint32(260,true)-1;
  const warnings=new Set();
  chip.logger={verbose(){},debug(){},info(){},warn(...args){if(warnings.size<8)warnings.add(args.join(" "));},error(...args){throw Error(args.join(" "));}};
  let uart='', reached=false;
  chip.uart[0].onByte=byte=>{uart+=String.fromCharCode(byte);};
  function run(){
    for(let step=0;step<250000000;step++){
      if(c.PC===reset){
        assert.equal(c.VTOR,vector);
        assert.equal(c.SP,0x20040000);
        console.log("PASS",mode,"app reset",reset.toString(16),"VTOR",vector.toString(16));
        reached=true;
      }
      if(uart.endsWith('\n')){
        assert.ok(reached);
        assert.match(uart,/RV2\|T\|/);
        console.log('PASS controller telemetry on blank journal',uart.trim());
        return;
      }
      if(c.waiting)clock.tick(clock.nanosToNextAlarm);
      else clock.tick(c.executeInstruction()*8);
    }
    throw Error("instruction limit");
  }
  try{run()}catch(e){console.error("PC",c.PC.toString(16),clock.nanos,[...warnings]);throw e;}
}
