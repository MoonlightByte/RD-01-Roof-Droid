// This module reports observations, never vehicle-control or collision-clearance decisions.
export const monotonicMs = () => Number(process.hrtime.bigint() / 1_000_000n);
const classes = new Set(['person', 'bicycle', 'car', 'motorcycle', 'motorbike', 'bus', 'truck']);
const finite = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

export function parseCameraFrame(packet, now) {
  if (!Buffer.isBuffer(packet) || packet.length > 12000) throw Error('camera packet size');
  const f = JSON.parse(packet.toString('utf8'));
  if (f.schema !== 1 || !/^[a-zA-Z0-9_-]{1,80}$/.test(f.source ?? '') ||
      !Number.isSafeInteger(f.sequence) || f.sequence < 0 ||
      !finite(f.published_mono_ms, 0, Number.MAX_SAFE_INTEGER) ||
      now - f.published_mono_ms < -100 || now - f.published_mono_ms > 1500 ||
      !Number.isSafeInteger(f.width) || !Number.isSafeInteger(f.height) ||
      !finite(f.width, 16, 4096) || !finite(f.height, 16, 4096) ||
      typeof f.inference_valid !== 'boolean' || !Array.isArray(f.detections) || f.detections.length > 32)
    throw Error('camera frame contract');
  const detections = f.detections.map(d => {
    if (typeof d.name !== 'string' || d.name.length > 64 || !finite(d.confidence, 0, 1) ||
        !finite(d.x, 0, f.width) || !finite(d.y, 0, f.height) ||
        !finite(d.w, 1, f.width) || !finite(d.h, 1, f.height) ||
        d.x + d.w > f.width || d.y + d.h > f.height) throw Error('camera box contract');
    return { name: d.name, confidence: d.confidence,
      x: d.x / f.width, y: d.y / f.height, w: d.w / f.width, h: d.h / f.height };
  });
  return { ...f, detections };
}

export class ObservationStore {
  constructor(clock = monotonicMs) {
    this.clock = clock;
    this.camera = null;
    this.controller = null;
    this.rejectedCameraPackets = 0;
    this.retiredSources = new Set();
    this.candidateSource = null;
    this.lastSourceSequence = -1;
    this.lastSourceAt = -Infinity;
    this.recentFrames = [];
  }
  ingestCamera(packet) {
    const now = this.clock();
    try {
      const f = parseCameraFrame(packet, now);
      if (this.retiredSources.has(f.source)) throw Error('retired camera source');
      if (this.camera?.source !== f.source) {
        // A process restart must establish a fresh increasing sequence twice.
        if (this.candidateSource?.source !== f.source || f.sequence <= this.candidateSource.sequence) {
          this.candidateSource = { source: f.source, sequence: f.sequence, at: now };
          return false;
        }
        if (now - this.candidateSource.at > 2000) {
          this.candidateSource = { source: f.source, sequence: f.sequence, at: now };
          return false;
        }
        if (this.camera) {
          this.retiredSources.add(this.camera.source);
          if (this.retiredSources.size > 64) this.retiredSources.delete(this.retiredSources.values().next().value);
        }
        this.recentFrames = [];
        this.lastSourceSequence = -1;
        this.lastSourceAt = -Infinity;
        this.candidateSource = null;
      }
      if (f.sequence <= this.lastSourceSequence || f.published_mono_ms < this.lastSourceAt)
        throw Error('out-of-order camera frame');
      this.lastSourceSequence = f.sequence;
      this.lastSourceAt = f.published_mono_ms;
      this.camera = { ...f, receivedAt: now };
      this.recentFrames.push({ at: now, valid: f.inference_valid, detections: f.detections });
      this.recentFrames = this.recentFrames.filter(v => now - v.at <= 3000).slice(-10);
      return true;
    } catch {
      this.rejectedCameraPackets++;
      return false;
    }
  }
  ingestController(c,sampledAt=this.clock()){
    const allowed=['UNCOMMISSIONED','UNHOMED','HOMING','READY','PANNING','CENTERING','REFERENCING','HALTED','REFERENCE_FAULT','HARD_FAULT','BENCH_SCAN'];
    if(!finite(sampledAt,0,this.clock())||this.clock()-sampledAt>750||!c||c.schema!==2||!allowed.includes(c.state)||
       typeof c.reference_valid!=='boolean'||(c.reference_valid?!finite(c.yaw_deg,0,359.999):c.yaw_deg!==null)||
       typeof c.hall_active!=='boolean'||typeof c.hall_ready!=='boolean'||typeof c.reference_warning!=='boolean'||
       typeof c.temperature_valid!=='boolean'||(c.temperature_valid?!finite(c.temperature_c,-2000,2000):c.temperature_c!==null)||typeof c.onchip_temperature!=='boolean'||typeof c.sensors_valid!=='boolean'||typeof c.lamp_enabled!=='boolean'||
       !Number.isSafeInteger(c.last_command_seq)||c.last_command_seq<0||!Number.isSafeInteger(c.uptime_ms)||c.uptime_ms<0||!/^[a-f\d]{8}$/i.test(c.boot??'')||
       !Number.isSafeInteger(c.sequence)||c.sequence<0||!Array.isArray(c.faults)||c.faults.some(x=>!['reference','sensor-wiring','driver','hard-timeout'].includes(x)))return false;
    if(this.controller?.boot===c.boot&&c.sequence<=this.controller.sequence)return false;
    this.controller={...c,receivedAt:sampledAt};return true;
  }
  snapshot(){
    const now=this.clock(),cameraAge=this.camera?now-this.camera.published_mono_ms:null,controllerAge=this.controller?now-this.controller.receivedAt:null;
    const cameraFresh=cameraAge!==null&&cameraAge>=-100&&cameraAge<=1500,c=controllerAge!==null&&controllerAge<=750?this.controller:null;
    const alerts=[];
    if(!c)alerts.push({id:'controller-offline',severity:'critical',text:'Controller unavailable'});
    else{
      if(c.state==='HARD_FAULT')alerts.push({id:'controller-fault',severity:'critical',text:'Fault latched; inspect and restart the controller'});
      if(c.state==='REFERENCE_FAULT')alerts.push({id:'reference-lost',severity:'warning',text:'Yaw reference lost; inspect, then explicitly enable to re-home'});
      if(c.state==='UNCOMMISSIONED')alerts.push({id:'uncommissioned',severity:'status',text:'Bench commissioning record required'});
      if(!c.reference_valid)alerts.push({id:'not-homed',severity:'status',text:'Not homed; heading unavailable'});
      if(c.reference_warning)alerts.push({id:'reference-needed',severity:'warning',text:'Yaw reference needed'});
      if(!c.sensors_valid)alerts.push({id:'sensors-unavailable',severity:'critical',text:'Fresh digital input/driver reports unavailable'});
      if(!c.temperature_valid||c.temperature_c<0||c.temperature_c>(c.onchip_temperature?40:45))alerts.push({id:'temperature',severity:'warning',text:'Motion temperature gate inhibited'});
    }
    if(!cameraFresh||!this.camera.inference_valid)alerts.push({id:'vision-unavailable',severity:'status',text:'Camera observations unavailable'});
    const counts={};
    if(cameraFresh&&this.camera.inference_valid)for(const d of this.camera.detections){if(!classes.has(d.name)||d.confidence<.65)continue;const sightings=this.recentFrames.filter(f=>now-f.at<=3000&&f.valid&&f.detections.some(x=>x.name===d.name&&x.confidence>=.65)).length;if(sightings>=3)counts[d.name]=(counts[d.name]??0)+1;}
    return {schema:2,generated_mono_ms:now,camera:{status:cameraFresh&&this.camera.inference_valid?'observing':'unavailable',age_ms:cameraAge,counts,field_of_view:'One camera view; three recent frames required. No distance or safe-gap estimate.'},controller:c?{...c,...(c.sensors_valid&&c.reference_valid?{}:{yaw_deg:null}),age_ms:controllerAge}:null,alerts,rejected_camera_packets:this.rejectedCameraPackets};
  }
}
