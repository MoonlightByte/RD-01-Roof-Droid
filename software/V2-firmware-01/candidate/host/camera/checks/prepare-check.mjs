import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {execFileSync,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const camera=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const root=await mkdtemp(resolve(tmpdir(),'rd01-prepare-'));
const repo=resolve(root,'rpicam-apps');
const revision='6ddd6ba738df3f2c97065899ed41fe6177b634c8';
execFileSync('git',['clone','--quiet','--no-checkout',resolve(process.argv[2]),repo]);
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const prepare=()=>spawnSync(process.execPath,[resolve(camera,'prepare-rpicam.mjs'),repo],{encoding:'utf8'});
git('config','core.autocrlf','false');
git('checkout','--detach',revision+'^');
const wrong=prepare();assert.notEqual(wrong.status,0);assert.match(wrong.stderr,/Expected rpicam-apps commit/);
git('checkout','--detach',revision);
const file=resolve(repo,'post_processing_stages/meson.build'),original=await readFile(file,'utf8');
await writeFile(file,original+'\n# local work\n');
const dirty=prepare();assert.notEqual(dirty.status,0);assert.match(dirty.stderr,/Expected a clean/);
assert.equal(await readFile(file,'utf8'),original+'\n# local work\n');
await writeFile(file,original);
const clean=prepare();assert.equal(clean.status,0,clean.stderr);git('diff','--check');
for(const name of ['rd01_observations_stage.cpp','rd01_observation_publisher.hpp'])
  assert.deepEqual(await readFile(resolve(repo,'post_processing_stages',name)),await readFile(resolve(camera,name)));
const config=JSON.parse(await readFile(resolve(repo,'assets/rd01-observations.json')));
assert.deepEqual(Object.keys(config),['imx500_object_detection','rd01_observations']);
assert.equal(config.imx500_object_detection.temporal_filter,undefined);
assert.equal(config.imx500_object_detection.save_input_tensor,undefined);
assert.match(await readFile(file,'utf8'),/assets_dir \/ 'rd01-observations.json'/);
const patched=git('diff'),repeat=prepare();assert.notEqual(repeat.status,0);assert.match(repeat.stderr,/Expected a clean/);
assert.equal(git('diff'),patched);
console.log(JSON.stringify({clean_patch:true,configuration_installed:true,stage_order_checked:true,
  copied_sources_match:true,negative_controls:['wrong_revision','dirty_checkout','already_patched'],
  rejected_inputs_unchanged:true,checkout:repo}));
