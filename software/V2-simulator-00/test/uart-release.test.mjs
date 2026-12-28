import {test} from 'node:test';
import assert from 'node:assert/strict';
import {World,paths} from '../src/world.mjs';
import {CommissionClient} from '../../V2-firmware-01/candidate/host/tools/commission-client.mjs';

test('FW01 control: strict shared-line release loses a chained register request',async()=>{
  const world=new World({persist:false,firmware:paths.uf2,enforceRelease:true});
  const {bench,host}=world;
  host.detach();
  const cli=new CommissionClient({send:async line=>bench.hostToPico(Buffer.from(line)),clock:host.now});
  bench.fromPico=b=>cli.bytes([b]);
  await world.advance(450);
  const result=cli.request('READ',[4]).catch(e=>e.reply);
  await world.advance(100);
  const {fields}=await result;
  assert.equal(fields.GCONF_actual,0x101);
  assert.equal(fields.CHOPCONF_actual,0);
  assert.equal(bench.tmc.timing.collisions,1);
  assert.ok(bench.tmc.timing.minReplyGapUs<4e6/115200);
  assert.equal(bench.tmc.stepsSeen,0);
});
