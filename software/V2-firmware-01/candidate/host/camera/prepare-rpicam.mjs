// Apply small, checked changes to a clean, pinned upstream checkout. No Python.
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(process.argv[2]??'');
const expected='6ddd6ba738df3f2c97065899ed41fe6177b634c8';
const sha=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
if(sha!==expected)throw Error(`Expected rpicam-apps commit ${expected}; found ${sha}`);
if(execFileSync('git',['-C',root,'status','--porcelain'],{encoding:'utf8'}).trim())
  throw Error('Expected a clean rpicam-apps checkout; preserve local work and use a fresh clone');
const file=resolve(root,'post_processing_stages/imx500/imx500_object_detection.cpp');
let src=await readFile(file,'utf8');
if(src.includes('rd01.inference_valid'))throw Error('RD01 patch already present; inspect instead of applying twice');
function once(source,oldText,newText){if(source.split(oldText).length!==2)throw Error('Upstream patch context mismatch');return source.replace(oldText,newText);}
src=once(src,'bool ObjectDetection::Process(CompletedRequestPtr &completed_request)\n{',
  'bool ObjectDetection::Process(CompletedRequestPtr &completed_request)\n{\n\tcompleted_request->post_process_metadata.Set("rd01.inference_valid", false);');
src=once(src,'\t\tprocessOutputTensor(objects, output_tensor, output_tensor_info, *scaler_crop);',
  '\t\tconst int rd01_result = processOutputTensor(objects, output_tensor, output_tensor_info, *scaler_crop);\n\t\tcompleted_request->post_process_metadata.Set("rd01.inference_valid", rd01_result == 0);');
const meson=resolve(root,'post_processing_stages/meson.build');
let build=await readFile(meson,'utf8');
build=once(build,"core_postproc_src = files([","core_postproc_src = files([\n    'rd01_observations_stage.cpp',");
build=once(build,"# Core assets\npostproc_assets += files([","# Core assets\npostproc_assets += files([\n    assets_dir / 'rd01-observations.json',");
const assets=JSON.parse(await readFile(resolve(root,'assets/imx500_mobilenet_ssd.json'),'utf8'));
const detection=assets.imx500_object_detection;
delete detection.save_input_tensor;delete detection.temporal_filter;
detection.max_detections=20;detection.threshold=.6;
const cameraConfig={imx500_object_detection:detection,rd01_observations:{}};
await writeFile(file,src);await writeFile(meson,build);
await copyFile(resolve(dirname(fileURLToPath(import.meta.url)),'rd01_observations_stage.cpp'),resolve(root,'post_processing_stages/rd01_observations_stage.cpp'));
await copyFile(resolve(dirname(fileURLToPath(import.meta.url)),'rd01_observation_publisher.hpp'),resolve(root,'post_processing_stages/rd01_observation_publisher.hpp'));
await writeFile(resolve(root,'assets/rd01-observations.json'),JSON.stringify(cameraConfig,null,2)+'\n');
console.log('Prepared RD01 export stage, freshness marker and installed camera configuration.');
