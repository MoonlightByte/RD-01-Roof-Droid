#pragma once
#include "model.hpp"
namespace v1 {
// Commissioning only. SWEEP carries signed travel, separate from absolute AIM.
constexpr int sweep_steps = 2 * turn_steps;
constexpr unsigned sweep_timeout_ms = 365000; // 720 degrees at 2 deg/s plus ramp and settling
// Neither the current profile nor the independent limits are adjustable.
// Smoothstep velocity with zero acceleration at both ends of each ramp.
// Its integral over the ramp is half the peak speed times the duration.
// Rise and brake specify peak acceleration, never average acceleration.
struct EasedMove {
 float peak=0,up=0,down=0,finish=0,lead=0;
 static float smooth(float x){x=std::clamp(x,0.f,1.f);return x*x*(3.f-2.f*x);}
 float rate(uint64_t ms)const{
  if(!peak)return 0;
  float t=float(ms)*.001f;
  if(lead&&t<lead)return smooth(t/lead);
  if(t<lead+up){
   const float start=lead?1.f:0.f;
   return start+(peak-start)*smooth((t-lead)/up);
  }
  if(t<finish-down)return peak;
  // Leave up to one step at a low finishing rate for pulse quantization.
  // Control stops on the target STEP, never on elapsed time alone.
  return std::min(peak,std::max(.5f,peak*smooth((finish-t)/down)));
 }
};
struct DriveProfile {
 int speed=8,rise=12,brake=12,floor=0,confirm=0;
 bool valid()const{
  return speed>=2&&speed<=18&&rise>=8&&rise<=12&&brake>=8&&brake<=12&&
   ((!floor&&!confirm)||(floor>=1&&floor<=1023&&confirm>=1&&confirm<=5));
 }
 EasedMove plan(int pulses)const{
  if(!valid()||pulses<=0||pulses>sweep_steps)return {};
  const float d=(pulses-.75f)/steps_degree;
  const float k=.75f*(1.f/rise+1.f/brake);
  float v=std::min(float(speed),std::sqrt(d/k));
  EasedMove m{v,1.5f*v/rise,1.5f*v/brake,d/v+k*v,0};
  // A slow first 0.4 degrees takes up play before a higher-speed move.
  // The two curves meet at 1 deg/s with zero acceleration. Deduct the
  // extra travel under the curves from cruise, including short profiles.
  const float added=.4f+.5f*m.up;
  if(speed>=10&&d>=k*v*v+added+.01f){
    m.lead=.8f;m.finish+=m.lead-added/v;
  }
  return m;
 }
 bool fits(int pulses)const{
  return valid()&&pulses>=0&&pulses<=turn_steps/4&&plan(pulses).finish<=13.5f;
 }
};
struct DriveGuard {
 DriveProfile profile{};
 uint64_t last_sample=0,armed_at=0;
 unsigned streak=0,reason=0;
 int last_sg=-1;
 bool check(const Inputs&i,uint32_t traveled,uint64_t elapsed){
  // CS is the driver's digital scale, not a measurement of coil current.
  if(i.driver_cs>15){reason=3;return false;}
  if(i.driver_hot){reason=4;return false;}
  if(!profile.floor)return true;
  if(i.sg_io_error){reason=2;return false;}
  if(traveled<16||elapsed<150){last_sample=i.sg_time;return true;}
  if(!armed_at){armed_at=i.now;last_sample=i.sg_time;}
  if(i.now<armed_at||i.now-armed_at>155){reason=2;return false;}
  if(i.sg_time<=last_sample||i.sg_time>i.now||i.now-i.sg_time>100||!i.sg_valid)return true;
  armed_at=i.now;last_sample=i.sg_time;last_sg=i.sg_value;
  streak=last_sg<=profile.floor?streak+1:0;
  if(streak>=unsigned(profile.confirm)){reason=1;return false;}
  return true;
 }
};
}
