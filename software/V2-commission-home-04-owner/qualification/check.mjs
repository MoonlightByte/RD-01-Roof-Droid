import {readFileSync} from 'node:fs';
import {issues} from './evidence.mjs';
const file=process.argv[2]??new URL('physical.json',import.meta.url);
const errors=issues(JSON.parse(readFileSync(file,'utf8')));
if(errors.length)throw Error(errors.join(', '));
console.log('RD01 mechanical review matched. Independent readings skipped. Live Motion-04 calibration and cold verification separate.');
