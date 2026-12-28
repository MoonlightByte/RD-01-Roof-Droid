#pragma once
#include <cstdint>
namespace v1 {
struct PulseResult {bool step=false,dir=false;};
// STEP milli-Hz; one call emits at most one rise and drops whole missed periods.
class Pulse {
 uint32_t tick_at_=0,ready_=0,rise_at_=0;uint64_t phase_=0;
 bool active_=false,high_=false,dir_=false,have_rise_=false;
 static constexpr uint64_t cycle=1000000000ull;
public:
 PulseResult tick(uint32_t now,bool enable,bool dir,uint32_t milli_hz){
  if(!enable||!milli_hz){active_=false;high_=false;phase_=0;return {false,dir_};}
  if(!active_){active_=true;tick_at_=now;ready_=now+100;phase_=0;}
  uint32_t elapsed=now-tick_at_;tick_at_=now;phase_+=uint64_t(milli_hz)*elapsed;
  if(high_){high_=false;return {false,dir_};}
  if(dir_!=dir){dir_=dir;ready_=now+100;phase_=0;return {false,dir_};}
  if(int32_t(now-ready_)<0)return {false,dir_};
  if(phase_>=cycle&&(!have_rise_||uint32_t(now-rise_at_)>=1042)){
   high_=true;have_rise_=true;rise_at_=now;phase_%=cycle;
  }
  return {high_,dir_};
 }
};
}
