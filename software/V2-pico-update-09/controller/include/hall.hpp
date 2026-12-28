#pragma once
#include <array>
#include <cstdint>
namespace v1 {
struct HallEvent {uint16_t phase=0;uint32_t at_us=0;bool active=false;uint32_t emitted_total=0;bool positive=true;};
struct HallSnapshot {uint32_t sampled_us=0;bool active=false,ready=false,overflow=false;};
// Timer IRQ samples; main drains inside an IRQ critical section.
// Three consecutive nominal 1 kHz samples. Phase/time are from the first sample.
class HallInput {
 std::array<HallEvent,8> queue_{};unsigned head_=0,size_=0;
 uint32_t sampled_=0,candidate_at_=0,candidate_total_=0;uint16_t candidate_phase_=0;unsigned count_=0;
 bool have_sample_=false,initialized_=false,candidate_=false,stable_=false,ready_=false,overflow_=false,candidate_positive_=true;
public:
 void sample(uint32_t now,bool active,uint16_t phase,uint32_t emitted_total=0,bool positive=true){
  if(have_sample_&&uint32_t(now-sampled_)<1000)return;
  bool gap=have_sample_&&uint32_t(now-sampled_)>1500;sampled_=now;have_sample_=true;
  if(!count_||gap||candidate_!=active){candidate_=active;candidate_at_=now;candidate_phase_=phase;candidate_total_=emitted_total;candidate_positive_=positive;count_=1;if(gap)ready_=false;}
  else if(count_<3)++count_;
  if(count_<3)return;ready_=true;
  if(!initialized_){initialized_=true;stable_=active;return;}
  if(stable_==active)return;stable_=active;
  if(size_==queue_.size()){overflow_=true;return;}
  queue_[(head_+size_)%queue_.size()]={candidate_phase_,candidate_at_,active,candidate_total_,candidate_positive_};++size_;
 }
 HallSnapshot snapshot()const{return {sampled_,stable_,ready_,overflow_};}
 bool pop(HallEvent&event){if(!size_)return false;event=queue_[head_];head_=(head_+1)%queue_.size();--size_;return true;}
};
}
