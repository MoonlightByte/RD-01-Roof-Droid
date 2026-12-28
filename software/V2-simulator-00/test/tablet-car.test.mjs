import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {startSimulator} from '../src/server.mjs';
import {watchCue} from '../../V2-tablet-ui-00/public/copilot.mjs';

test('virtual car pairing and indicator controls reach the station with fresh simulated data',async()=>{
  const {server,world,token}=startSimulator({port:0,persist:false});
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const post=async(path,data)=>{
    const res=await fetch(origin+path,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,
      'Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.equal(res.status,200);
    return res.json();
  };
  try{
    for(const path of ['/sim/','/station','/avc.mjs','/copilot.mjs','/transport.mjs'])
      assert.equal((await fetch(origin+path)).status,200,path);
    await post('/sim/action',{type:'dongle_button'});
    const found=await post('/api/station/car',{action:'search'});
    const {address}=found.found.find(d=>d.name.startsWith('OBDLink'));
    await post('/api/station/car',{action:'pair',address});
    for(const [gear,indicator,angle] of [['D','left',270],['R','left',180],['D','right',90],['D','off',null]]){
      await post('/sim/action',{type:'car',gear,speed_kph:5,indicator});
      const until=Date.now()+5000;
      let car;
      do{
        await new Promise(resolve=>setTimeout(resolve,100));
        car=(await (await fetch(origin+'/api/station',{headers:{Authorization:'Bearer '+token}})).json()).car;
      }while(Date.now()<until&&(car.gear!==gear||car.indicator!==indicator||car.link!=='ok'));
      assert.equal(car.simulated,true);
      assert.equal(car.gear,gear);
      assert.equal(watchCue(car,true)?.angle??null,angle);
    }
  }finally{world.stop();server.closeAllConnections();server.close();}
});
