// Same RD01 changes as the sealed V2-firmware-01/candidate/host/camera/prepare-rpicam.mjs,
// moved to rpicam-apps v1.15.0 because Raspberry Pi OS now ships libcamera 0.8 and the sealed
// build (rpicam-apps 1.12.0 on libcamera 0.7) no longer loads. The RD01 stage and publisher
// sources are taken unchanged from the sealed folder.
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(process.argv[2]??'');
const sealed=resolve(dirname(fileURLToPath(import.meta.url)),'../V2-firmware-01/candidate/host/camera');
const expected='213ea42f359dc77e5dd7a74db588c2166a1635d1';   // tag v1.15.0
const sha=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
if(sha!==expected)throw Error(`Expected rpicam-apps v1.15.0 (${expected}); found ${sha}`);
if(execFileSync('git',['-C',root,'status','--porcelain'],{encoding:'utf8'}).trim())
  throw Error('Expected a clean rpicam-apps checkout; use a fresh clone');
const file=resolve(root,'post_processing_stages/imx500/imx500_object_detection.cpp');
let src=await readFile(file,'utf8');
function once(source,oldText,newText){if(source.split(oldText).length!==2)throw Error('Upstream patch context mismatch');return source.replace(oldText,newText);}
src=once(src,'bool ObjectDetection::Process(CompletedRequestPtr &completed_request)\n{',
  'bool ObjectDetection::Process(CompletedRequestPtr &completed_request)\n{\n\tcompleted_request->post_process_metadata.Set("rd01.inference_valid", false);');
src=once(src,'\t\tprocessOutputTensor(objects, output_tensor, output_tensor_info, *scaler_crop);',
  '\t\tconst int rd01_result = processOutputTensor(objects, output_tensor, output_tensor_info, *scaler_crop);\n\t\tcompleted_request->post_process_metadata.Set("rd01.inference_valid", rd01_result == 0);');
const meson=resolve(root,'post_processing_stages/meson.build');
let build=await readFile(meson,'utf8');
build=once(build,"core_postproc_src = files([","core_postproc_src = files([\n    'rd01_observations_stage.cpp',");
build=once(build,"# Core assets\npostproc_assets += files([","# Core assets\npostproc_assets += files([\n    assets_dir / 'rd01-observations.json',");
const detection=JSON.parse(await readFile(resolve(root,'assets/imx500_mobilenet_ssd.json'),'utf8')).imx500_object_detection;
delete detection.save_input_tensor;delete detection.temporal_filter;
detection.max_detections=20;detection.threshold=.6;
await writeFile(file,src);await writeFile(meson,build);
for(const f of ['rd01_observations_stage.cpp','rd01_observation_publisher.hpp'])await copyFile(resolve(sealed,f),resolve(root,'post_processing_stages',f));
await writeFile(resolve(root,'assets/rd01-observations.json'),JSON.stringify({imx500_object_detection:detection,rd01_observations:{}},null,2)+'\n');

// Read the adaptive quality request in the existing JPEG encoder. Keep the original
// camera option as the fallback when the monitor has no active request.
const encoder=resolve(root,'encoder/mjpeg_encoder.cpp');
let jpeg=await readFile(encoder,'utf8');
jpeg=once(jpeg,'#include "mjpeg_encoder.hpp"','#include "mjpeg_encoder.hpp"\n#include "rd01_quality.hpp"');
jpeg=once(jpeg,'jpeg_set_quality(&cinfo, options_->Get().quality, TRUE);',
  'jpeg_set_quality(&cinfo, rd01_quality(options_->Get().quality), TRUE);');
await copyFile(new URL('rd01_quality.hpp',import.meta.url),resolve(root,'encoder/rd01_quality.hpp'));
await writeFile(encoder,jpeg);
console.log('Prepared rpicam-apps v1.15.0 with RD01 observations and adaptive JPEG quality.');
