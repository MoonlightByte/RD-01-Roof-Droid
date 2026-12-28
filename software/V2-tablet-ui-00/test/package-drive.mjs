// Local bench APK only. Keep the phone header, timestamps, raw messages,
// adapter addresses, routes and tire IDs off the tablet.
import {recording} from './recorded-elm.mjs';
import {decode} from '../host/vehicle-feed.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [src,dest]=process.argv.slice(2);
const {events,timed,last,other}=recording(readFileSync(src,'utf8'));
assert.ok(timed&&other===0&&last>0&&last<7200000);
const rows=events.map(e=>{
  if(e.reset)return [e.end,e.end,'reset',null];
  const value=e.key==='volts'?{adapter_v:parseFloat(e.raw)}:
    e.result==='ok'?decode(e.key,Buffer.from(e.raw,'hex')):null;
  if(value)delete value.doors_raw;
  return [e.end,e.at,e.key,value];
});
const count=rows.filter(r=>r[2]!=='reset'&&r[2]!=='volts').length;
assert.ok(count>0);
writeFileSync(dest,'export default '+JSON.stringify({rows,last,count})+';\n');
console.log('Local playback',count,'reads in',last,'ms');
