#pragma once
#include "model.hpp"
namespace v1 {
// An estimate in the Pico's logical step coordinates. This is separate from
// Calibration, the normal HOME reference and the persistent flash journal.
class BenchHome {
 HallEvent entry_{};
 bool inside_=false,seeded_=false;
 uint16_t zero_=0,centre_=0;
 uint32_t passes_=0;
public:
 bool seeded()const{return seeded_;}
 // A supervised stop may pause inside the magnet. Keep the entry until
 // the exit, a sample gap or an invalid traversal, even across sessions.
 void release(){seeded_=false;}
 uint32_t passes()const{return passes_;}
 int centre()const{return passes_?int(centre_):-1;}
 int position(uint16_t raw)const{return seeded_?int(phase(int(raw)-zero_)):-1;}
 void seed(uint16_t raw,uint16_t position){
  zero_=phase(int(raw)-position);seeded_=true;
 }
 // Use both debounced boundaries, including when the head crosses 0/360.
 // Starting inside the magnet, a reversal, an implausibly wide pulse or a
 // gap in sampling leaves the last estimate intact.
 void observe(const Inputs&i){
  if(!hall_health(i)){inside_=false;return;}
  for(unsigned j=0;j<i.event_count;j++){
   const HallEvent&e=i.events[j];
   if(e.phase>=turn_steps){inside_=false;continue;}
   if(e.active){entry_=e;inside_=true;continue;}
   if(!inside_)continue;
   inside_=false;
   uint32_t width=e.emitted_total-entry_.emitted_total;
   if(e.positive!=entry_.positive||width<2||width>turn_steps/8)continue;
   const int sign=e.positive?1:-1;
   if(phase(int(entry_.phase)+sign*int(width))!=e.phase)continue;
   centre_=phase(int(entry_.phase)+sign*int(width/2));
   ++passes_;
   if(seeded_)zero_=centre_;
  }
  if(inside_&&i.emitted_total-entry_.emitted_total>turn_steps/8)inside_=false;
 }
};
}
