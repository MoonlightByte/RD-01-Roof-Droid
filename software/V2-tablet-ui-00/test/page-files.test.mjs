import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const page=new URL('../public/',import.meta.url),app=new URL('../../V2-tablet-app-00/src/org/rd01/copilot/CockpitAssets.java',import.meta.url);
// One file missing from the app's list stops the whole page at "Starting".
test('the installed app and the station serve every script the page loads',{skip:!existsSync(app)},()=>{
  const seen=new Set(),queue=['app.mjs'];
  while(queue.length){
    const name=queue.pop();if(seen.has(name)||!existsSync(new URL(name,page)))continue;
    seen.add(name);
    for(const m of readFileSync(new URL(name,page),'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]\.\/([\w-]+\.mjs)['"]/g))queue.push(m[1]);
  }
  assert.ok(seen.size>15,String(seen.size));
  const java=readFileSync(app,'utf8'),host=readFileSync(new URL('../host/station.mjs',import.meta.url),'utf8');
  for(const name of seen){assert.ok(java.includes('"/'+name+'"'),'app list lacks '+name);assert.ok(host.includes(name),'station list lacks '+name);}
});
