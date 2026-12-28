import test from 'node:test';
import assert from 'node:assert/strict';
import {companionPort} from '../host/companion-port.mjs';
import {encodeLine,decodeLine} from '../../V2-firmware-01/candidate/host/src/serial-protocol.mjs';

for(const revision of [8,9,10]){
  test('Motion '+revision+' qualification, light and stale telemetry',()=>{
    let time=100, controller=null;
    const sent=[], boot='11110000';
    const station={clock:()=>time, store:{
      snapshot:()=>({controller}),
      ingestController:c=>{controller={...c,age_ms:0};return true;}
    }};
    const port=companionPort(station,async line=>{sent.push(decodeLine(line.trim()));});
    const feed=fields=>port.reader.push(Buffer.from(encodeLine(fields)));
    const pages={
      0:[0,1,1,1,0,0,7,0],2:[0,110,500,300,8,1,15,9],3:[0,0,0,0,0,0,0,0],
      7:[0,0,1,0,0,0,0,0],12:[revision,1,18,12,19360,365000,15,9],
      13:[0,0,0,0,0,0,0,5],14:[2,1,300,0,0,0,0,0],15:[0,0,0,0,0,0,0,0]
    };
    for(let i=0;i<64;i++){
      time+=100;
      feed(['RV2','T',boot,time,1,0,-1,0,0,1,2300,1,1,0,0,0,1]);
      port.tick();
      for(const msg of sent.splice(0)){
        if(msg[1]==='Q')feed(['RV2','R',boot,msg[2],time]);
        else {
          assert.equal(msg[5],'READ');
          feed(['RV2','S',boot,msg[3],pages[msg[6]]?1:0,msg[6],...(pages[msg[6]]??Array(8).fill(0))]);
        }
      }
    }
    assert.equal(port.driver().firmware,revision);
    assert.equal(port.qualified(),revision!==10);
    if(revision===10)assert.throws(()=>port.light(250));
    else{
      assert.equal(port.driver().recovery.phase,'idle');
      port.light(250);
      assert.equal(sent.at(-1)[5],'LIGHT');
    }
    time+=3200;
    assert.equal(port.qualified(),false);
    assert.throws(()=>port.light(250));
  });
}
