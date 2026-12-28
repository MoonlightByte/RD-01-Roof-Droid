#pragma once
#include "hall.hpp"
#include "gearing.hpp"
#include <array>
#include <algorithm>
#include <cmath>
#include <cstdint>
namespace v1 {
constexpr uint16_t turn_steps=v2::yaw_scaling::pulses_per_turn;
constexpr float steps_degree=float(turn_steps)/360.f;
inline uint16_t phase(int value){value%=turn_steps;if(value<0)value+=turn_steps;return uint16_t(value);}
inline int phase_error(int target,int current){int d=int(phase(target-current));if(d>turn_steps/2)d-=turn_steps;return d;}
inline float wrap_degrees(float x){x=std::fmod(x,360.f);if(x<0)x+=360.f;return x;}
enum class State:uint8_t {Uncommissioned,Unhomed,Homing,Ready,Panning,Centering,Referencing,Halted,ReferenceFault,HardFault,BenchScan};
enum class Action:uint8_t {Heartbeat,Enable,Yaw,Centre,RecoverCentre,Stop,Lamp,Disable};
enum Fault:uint8_t {Reference=1,Sensor=2,Driver=4,Timeout=8};
struct Calibration {
 bool commissioned=false,windows_set=false,positive_dir_high=false,approach_positive=true;
 // Relative to the preferred-direction window centre; unset is never measured zero.
 std::array<uint16_t,2> on{65535,65535},off{65535,65535}; // negative,positive
 uint16_t tolerance_steps=0,home_speed_mdeg_s=0;
 bool windows_valid()const{
  if(!windows_set||!tolerance_steps||tolerance_steps>turn_steps/360||!home_speed_mdeg_s||home_speed_mdeg_s>15000)return false;
  for(unsigned k=0;k<2;k++)if(on[k]>=turn_steps||off[k]>=turn_steps||on[k]==off[k])return false;
  unsigned k=approach_positive?1:0;int width=approach_positive?phase(int(off[k])-on[k]):phase(int(on[k])-off[k]);
  int centre=phase(int(on[k])+(approach_positive?1:-1)*width/2);
  float half=std::abs(phase_error(0,on[k]))/steps_degree,rate=home_speed_mdeg_s/1000.f;
  // Fixed accepted speed must stop inside the measured half-window.
  // Response reserve = 50 ms output watchdog + 3 ms debounce + 50 us callback,
  // plus two STEP quanta. This is digital coherence, not physical qualification.
  float stop=rate*rate/72.f+rate*.05305f+2.f/steps_degree;
  return std::abs(phase_error(0,centre))<=1&&stop<=half;
 }
 bool valid()const{return commissioned&&windows_valid();}
 float home_rate()const{return home_speed_mdeg_s/1000.f;}
};
struct Inputs {
 uint64_t now=0,sampled_at=0;
 uint16_t phase=0;uint32_t emitted_total=0;
 bool hall_active=false,hall_ready=false,hall_overflow=false,driver_ok=false,temperature_ok=false,onchip_temperature=false;
 float temperature=0;
 uint64_t sg_time=0;uint16_t sg_value=0;uint8_t driver_cs=0;
 bool sg_valid=false,sg_io_error=false,driver_hot=false;
 std::array<HallEvent,8> events{};unsigned event_count=0;
};
struct Command {uint32_t boot=0,sequence=0;uint64_t deadline=0;Action action=Action::Heartbeat;int32_t argument=0;bool enabled=false;};
struct Outputs {float yaw_rate=0;bool enable=false;};
inline bool fresh(const Inputs&i){return i.now>=i.sampled_at&&i.now-i.sampled_at<=50;}
inline bool thermal(const Inputs&i){return i.temperature_ok&&std::isfinite(i.temperature)&&i.temperature>=0&&i.temperature<=(i.onchip_temperature?40.f:45.f);}
inline bool hall_health(const Inputs&i){return fresh(i)&&i.phase<turn_steps&&i.hall_ready&&!i.hall_overflow;}
inline float chip_temperature(uint16_t raw){return 27.f-((float(raw)*3.3f/4096.f)-.706f)/.001721f;}
}
