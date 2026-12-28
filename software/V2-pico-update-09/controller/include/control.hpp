#pragma once
#include "model.hpp"
#include "bench_home.hpp"
#include "drive_profile.hpp"
namespace v1 {
struct ScanData {uint16_t on=65535,off=65535;unsigned on_count=0,off_count=0;bool done=false;};
struct FirstFault {
 uint64_t now=0,sampled_at=0;
 uint32_t emitted_total=0;
 uint16_t phase=0;
 uint8_t bit=0;
 bool ready=false,overflow=false;
};
class Control {
 FirstFault first_{};
 BenchHome estimate_{};
 EasedMove ramp_{};DriveGuard guard_{};int bench_sign_=1;
 uint16_t bench_origin_=0;
 uint32_t bench_distance_=0,bench_timeout_=0;
 uint32_t bench_start_=0;
 uint64_t bench_keep_=0;
 void drop_estimate(){estimate_.release();bench_keep_=0;}

 Calibration cal_;uint32_t boot_,seq_=0,last_total_=0;bool have_seq_=false,started_=false;
 State state_=State::Uncommissioned;uint8_t faults_=0;uint32_t search_start_total_=0;
 bool permission_=false,have_link_=false,referenced_=false,candidate_=false,safety_centre_=false,lamp_=false,bench_=false;
 uint64_t link_at_=0,stage_at_=0,idle_at_=0,last_operator_=0,travel_=0,pan_ms_=0,last_tick_=0,search_travel_=0;
 uint16_t origin_=0,target_=0,previous_phase_=0;float velocity_=0;int home_stage_=0;
 std::array<bool,4> seen_{};std::array<uint64_t,4> missing_at_{};
 std::array<ScanData,2> scans_{};int scan_direction_=1;uint32_t scan_start_=0;
 int heading_steps(uint16_t raw)const{return phase(int(raw)-origin_);}
 void stage(State s,uint64_t now){state_=s;stage_at_=now;if(s==State::Ready)idle_at_=now;}
 void fault(uint8_t f,const Inputs&i){
  if(!first_.bit)first_={i.now,i.sampled_at,i.emitted_total,i.phase,f,i.hall_ready,i.hall_overflow};
  drop_estimate();faults_|=f;permission_=false;referenced_=candidate_=false;safety_centre_=false;lamp_=false;velocity_=0;stage(faults_&~Reference?State::HardFault:State::ReferenceFault,i.now);}
 void seek(const Inputs&i,bool maintenance){
  search_travel_=0;search_start_total_=i.emitted_total;candidate_=false;home_stage_=i.hall_active?0:1;
  stage(maintenance?State::Referencing:State::Homing,i.now);
 }
 bool common(const Inputs&i)const{return hall_health(i)&&i.driver_ok&&thermal(i);}
 uint16_t edge(unsigned k)const{return (k%2)?cal_.off[k/2]:cal_.on[k/2];}
 bool crosses(int from,int to,int p,bool positive)const{
  int movement=positive?phase(to-from):phase(from-to),distance=positive?phase(p-from):phase(from-p);
  return movement>0&&movement<turn_steps/2&&distance>0&&distance<=movement;
 }
 void check_index(const Inputs&i,int direction){
  if(!referenced_)return;
  int current=heading_steps(i.phase),prior=heading_steps(previous_phase_);unsigned base=direction>0?2:0;
  if(direction)for(unsigned k=base;k<base+2;k++){
   int start=phase(int(edge(k))-(direction>0?int(cal_.tolerance_steps):-int(cal_.tolerance_steps)));
   int end=phase(int(edge(k))+(direction>0?int(cal_.tolerance_steps):-int(cal_.tolerance_steps)));
   if(crosses(prior,current,start,direction>0)){seen_[k]=false;missing_at_[k]=0;}
   if(crosses(prior,current,end,direction>0)&&!seen_[k])missing_at_[k]=i.now+3;
  }
  for(unsigned j=0;j<i.event_count;j++){
   auto e=i.events[j];unsigned d=e.positive?1:0,k=d*2+(e.active?0:1);
   if(std::abs(phase_error(edge(k),heading_steps(e.phase)))>cal_.tolerance_steps){fault(Reference,i);return;}
   seen_[k]=true;missing_at_[k]=0;
   if(!e.active&&seen_[d*2]){travel_=pan_ms_=0;seen_[d*2]=false;}
  }
  for(unsigned k=0;k<4;k++)if(missing_at_[k]&&i.now>=missing_at_[k]&&!seen_[k]){fault(Reference,i);return;}
 }
public:
 const BenchHome& estimate()const{return estimate_;}
 void keep_estimate(uint64_t now){if(estimate_.seeded())bench_keep_=now;}
 bool seed_estimate(const Inputs&i,uint16_t position){
  if(!bench_||faults_||cal_.valid()||!common(i)||state_!=State::Uncommissioned||
     permission_||estimate_.seeded()||position>=turn_steps)return false;
  estimate_.seed(i.phase,position);bench_keep_=i.now;return true;
 }
 const DriveGuard& guard()const{return guard_;}
 bool fast_sg()const{return estimate_.seeded()&&state_==State::Panning&&guard_.profile.floor;}
 bool bench_aim(const Inputs&i,uint16_t target,DriveProfile profile={}){
  if(target>=turn_steps||!estimate_.seeded())return false;
  const int delta=phase_error(target,estimate_.position(i.phase));
  if(!profile.fits(std::abs(delta)))return false;
  return bench_move(i,delta,profile,false);
 }
 bool bench_sweep(const Inputs&i,int delta,DriveProfile profile){
  if(!delta||delta < -sweep_steps||delta > sweep_steps)return false;
  return bench_move(i,delta,profile,true);
 }
private:
 bool bench_move(const Inputs&i,int delta,DriveProfile profile,bool sweep){
  if(!bench_||faults_||cal_.valid()||!common(i)||state_!=State::Uncommissioned||
     permission_||!estimate_.seeded()||i.now<bench_keep_||i.now-bench_keep_>500)return false;
  if(!profile.valid()||i.driver_cs>15||i.driver_hot)return false;
  const auto ramp=profile.plan(std::abs(delta));
  if(delta && !ramp.peak)return false;
  const auto deadline=sweep?unsigned(std::ceil(ramp.finish*1000.f))+2000u:15000u;
  if(deadline>sweep_timeout_ms)return false;
  ramp_=ramp;bench_timeout_=deadline;
  guard_=DriveGuard{};guard_.profile=profile;bench_sign_=delta>=0?1:-1;
  // Freeze travel at acceptance. A Hall correction can never cause a surprise
  // extra turn or reverse the current move to chase the corrected coordinate.
  bench_origin_=i.phase;bench_distance_=std::abs(delta);bench_start_=i.emitted_total;
  velocity_=0;stage(State::Panning,i.now);return true;
 }
public:
 Control(uint32_t boot,Calibration cal):cal_(cal),boot_(boot){state_=cal.valid()?State::Unhomed:State::Uncommissioned;}
 State state()const{return state_;}uint8_t faults()const{return faults_;}uint32_t boot()const{return boot_;}
 uint32_t last_sequence()const{return have_seq_?seq_:0;}bool permitted()const{return permission_;}
 bool referenced()const{return referenced_;}bool lamp()const{return lamp_&&cal_.valid()&&!faults_;}
 float yaw(uint16_t raw)const{return heading_steps(raw)/steps_degree;}
 uint64_t travel()const{return travel_;}uint64_t panning_ms()const{return pan_ms_;}
 bool reference_due()const{return travel_>=v2::yaw_scaling::reference_due_pulses||pan_ms_>=300000;}
 bool reference_warning()const{return travel_>=v2::yaw_scaling::reference_warning_pulses||pan_ms_>=900000;}
 const ScanData&scan_data(bool positive)const{return scans_[positive?1:0];}
 void reset_scans(){scans_={};}
 bool configure(Calibration cal,uint64_t now){if(faults_||permission_||state_==State::BenchScan)return false;drop_estimate();cal_=cal;referenced_=candidate_=false;lamp_=false;velocity_=0;stage(cal.valid()?State::Unhomed:State::Uncommissioned,now);return true;}
 // A verified link only permits a fresh supervised start. Keep the sequence
 // watermark, original fault receipt and all non-driver fault latches.
 bool release_driver_inhibit(const Inputs&i){
  if(state_!=State::HardFault||faults_!=Driver||bench_||permission_||!cal_.valid()||!common(i))return false;
  quiesce(i.now);
  faults_=0;have_link_=false;link_at_=0;referenced_=candidate_=false;
  seen_={};missing_at_={};target_=origin_=0;previous_phase_=i.phase;
  stage(State::Unhomed,i.now);return true;
 }
 const FirstFault& first_fault()const{return first_;}
 void latch_fault(uint8_t f,const Inputs&i){fault(f,i);}
 void quiesce(uint64_t now){drop_estimate();permission_=false;safety_centre_=false;velocity_=0;lamp_=false;bench_=false;if(!faults_)stage(cal_.valid()?State::Halted:State::Uncommissioned,now);}
 void bench_authority(bool active,uint64_t now){bench_=active;if(!active&&state_==State::BenchScan){velocity_=0;stage(cal_.valid()?State::Halted:State::Uncommissioned,now);}}
 bool begin_scan(int direction,const Inputs&i){
  if(!bench_||faults_||!common(i)||(direction!=1&&direction!=-1)||state_==State::BenchScan)return false;
  permission_=false;referenced_=false;scan_direction_=direction;scan_start_=i.emitted_total;scans_[direction>0?1:0]={};velocity_=0;stage(State::BenchScan,i.now);return true;
 }
 bool command(const Command&c,const Inputs&i){
  if(c.boot!=boot_||c.sequence>0x7fffffffu||(have_seq_&&c.sequence<=seq_)||c.deadline<i.now||c.deadline-i.now>500)return false;
  seq_=c.sequence;have_seq_=true;
  if(c.action!=Action::Heartbeat)last_operator_=i.now;
  if(c.action==Action::Stop||c.action==Action::Disable){drop_estimate();permission_=false;safety_centre_=false;velocity_=0;lamp_=false;if(!faults_)stage(cal_.valid()?State::Halted:State::Uncommissioned,i.now);return true;}
  if(c.action==Action::Lamp&&c.argument==0){lamp_=false;return true;}
  if((faults_&~Reference)||!cal_.valid()||!common(i)||state_==State::BenchScan)return false;
  if(c.action==Action::Enable){
   if(!c.enabled)return false;link_at_=i.now;have_link_=true;last_operator_=i.now;
   if(permission_&&!faults_)return true; // no repeated-ENABLE search/deadline renewal
   faults_&=uint8_t(~Reference);permission_=true;safety_centre_=false;
   if(!referenced_)seek(i,false);else{target_=heading_steps(i.phase);velocity_=0;stage(State::Ready,i.now);}return true;
  }
  if(faults_)return false;
  if(c.action==Action::Heartbeat){if(!permission_||!c.enabled)return false;link_at_=i.now;have_link_=true;return true;}
  if(c.action==Action::Centre||c.action==Action::RecoverCentre){if(!referenced_||!permission_||!have_link_||i.now-link_at_>500)return false;target_=0;safety_centre_=true;last_operator_=i.now;stage(State::Centering,i.now);return true;}
  if(!permission_||!c.enabled||!have_link_||i.now-link_at_>500)return false;
  if(c.action==Action::Lamp){if(c.argument!=1000)return false;lamp_=true;return true;}
  if(c.action!=Action::Yaw||!referenced_||c.argument< -360000||c.argument>360000)return false;
  target_=phase(int(std::lround((c.argument/1000.f)*steps_degree)));safety_centre_=false;last_operator_=i.now;stage(State::Panning,i.now);return true;
 }
 Outputs tick(const Inputs&i){
  estimate_.observe(i);
  Outputs out{};uint64_t dt=started_&&i.now>=last_tick_?i.now-last_tick_:0;last_tick_=i.now;
  uint32_t emitted=started_?uint32_t(i.emitted_total-last_total_):0;last_total_=i.emitted_total;
  if(!started_){previous_phase_=i.phase;started_=true;}
  bool moving=state_==State::Panning||state_==State::Centering||state_==State::Homing||state_==State::Referencing||state_==State::BenchScan;
  if((cal_.valid()||moving)&&(!hall_health(i)))fault(Sensor,i);
  if((cal_.valid()||moving)&&!i.driver_ok)fault(Driver,i);
  if(faults_){previous_phase_=i.phase;return out;}
  if(!thermal(i)){drop_estimate();permission_=false;safety_centre_=false;velocity_=0;if(moving)stage(referenced_?State::Halted:(cal_.valid()?State::Unhomed:State::Uncommissioned),i.now);previous_phase_=i.phase;return out;}
  if(estimate_.seeded()){
   if(!bench_||i.now<bench_keep_||i.now-bench_keep_>500){
    drop_estimate();velocity_=0;stage(State::Uncommissioned,i.now);return out;
   }
   if(state_!=State::Panning)return out;
   // Unsigned subtraction spans the hardware counter wrap. Check direction
   // against the raw phase even as the Hall-based heading is corrected.
   const uint32_t traveled=i.emitted_total-bench_start_;
   if(i.now-stage_at_>bench_timeout_||traveled>bench_distance_||
      phase(int(bench_origin_)+bench_sign_*int(traveled))!=i.phase){fault(Timeout,i);return out;}
   if(traveled==bench_distance_){velocity_=0;stage(State::Uncommissioned,i.now);return out;}
   if(!guard_.check(i,i.emitted_total-bench_start_,i.now-stage_at_)){fault(Driver,i);return out;}
   velocity_=bench_sign_*ramp_.rate(i.now-stage_at_);
   return {velocity_,velocity_!=0};
  }
  if(state_==State::BenchScan){
   if(!bench_){velocity_=0;stage(State::Uncommissioned,i.now);return out;}
   auto&sc=scans_[scan_direction_>0?1:0];uint32_t distance=i.emitted_total-scan_start_;
   for(unsigned j=0;j<i.event_count;j++){
    auto e=i.events[j];uint32_t at=e.emitted_total-scan_start_;
    if(!at||at>turn_steps*5u/4u)continue; // no pre-command edge or unbounded old count
    if(e.active&&(at<=turn_steps||sc.on_count==0)){if(!sc.on_count)sc.on=e.phase;++sc.on_count;}
    if(!e.active&&(at<=turn_steps||sc.off_count==0)){if(!sc.off_count)sc.off=e.phase;++sc.off_count;}
   }
   if(distance>turn_steps*5u/4u){fault(Sensor,i);return out;}
   if(i.now-stage_at_>35000){fault(Timeout,i);return out;}
   if(distance>=turn_steps&&sc.on_count==1&&sc.off_count==1)sc.done=true;
   float desired=sc.done?0.f:scan_direction_*15.f;float increment=36.f*std::min<uint64_t>(dt,50)/1000.f;velocity_+=std::fmax(-increment,std::fmin(increment,desired-velocity_));
   if(sc.done&&std::abs(velocity_)<.01f){velocity_=0;stage(State::Uncommissioned,i.now);return out;}return {velocity_,velocity_!=0};
  }
  if(!cal_.valid()){state_=State::Uncommissioned;velocity_=0;previous_phase_=i.phase;return out;}
  int direction=phase_error(i.phase,previous_phase_);direction=(direction>0)-(direction<0);
  check_index(i,direction);if(faults_){previous_phase_=i.phase;return out;}
  if(referenced_){travel_+=emitted;if(state_==State::Panning||state_==State::Centering||state_==State::Referencing)pan_ms_+=dt;}
  if(have_link_&&i.now-link_at_>500){permission_=false;if(referenced_&&state_!=State::Halted&&!safety_centre_){target_=0;safety_centre_=true;stage(State::Centering,i.now);}else if(!referenced_){velocity_=0;stage(State::Unhomed,i.now);}}
  if(state_==State::Ready&&reference_due()&&permission_&&i.now-idle_at_>=10000&&i.now-last_operator_>=10000)seek(i,true);
  if(state_==State::Referencing){
   search_travel_+=emitted;
   if(home_stage_<2&&!reference_due())home_stage_=2; // only a validated natural signature clears debt
   if(home_stage_<2&&search_travel_>turn_steps){fault(Sensor,i);return out;}
   if(i.now-stage_at_>uint64_t(std::ceil(360000.f/cal_.home_rate()+2000.f))){fault(Timeout,i);return out;}
   if(home_stage_==0&&!i.hall_active)home_stage_=1;
   float desired=home_stage_==2?0.f:(cal_.approach_positive?1.f:-1.f)*(home_stage_==0?-1.f:1.f)*cal_.home_rate();
   float increment=36.f*std::min<uint64_t>(dt,50)/1000.f;velocity_+=std::fmax(-increment,std::fmin(increment,desired-velocity_));
   if(home_stage_==2&&std::abs(velocity_)<.01f){velocity_=0;target_=heading_steps(i.phase);stage(State::Ready,i.now);}
   previous_phase_=i.phase;return {velocity_,velocity_!=0&&permission_};
  }
  if(state_==State::Homing){
   search_travel_+=emitted;
   if(search_travel_>turn_steps){fault(Sensor,i);return out;}
   uint64_t timeout=uint64_t(std::ceil(360000.f/cal_.home_rate()+2000.f));
   if(i.now-stage_at_>timeout){fault(Timeout,i);return out;}
   bool positive=cal_.approach_positive;unsigned d=positive?1:0;
   if(home_stage_==0&&!i.hall_active)home_stage_=1;
   if(home_stage_==1)for(unsigned j=0;j<i.event_count;j++)if(i.events[j].active&&i.events[j].positive==cal_.approach_positive&&uint32_t(i.events[j].emitted_total-search_start_total_)>0&&uint32_t(i.events[j].emitted_total-search_start_total_)<=turn_steps){
    origin_=phase(int(i.events[j].phase)-cal_.on[d]);candidate_=true;home_stage_=2;target_=0;break;
   }
   if(home_stage_<2){
    int sign=(positive?1:-1)*(home_stage_==0?-1:1);
    float desired=sign*cal_.home_rate(),increment=36.f*std::min<uint64_t>(dt,50)/1000.f;velocity_+=std::fmax(-increment,std::fmin(increment,desired-velocity_));previous_phase_=i.phase;return {velocity_,velocity_!=0&&permission_};
   }
  }
  if(!(referenced_||candidate_)||(!permission_&&!safety_centre_)){velocity_=0;previous_phase_=i.phase;return out;}
  if(moving&&i.now-stage_at_>30000&&state_!=State::Homing&&state_!=State::Referencing){fault(Timeout,i);return out;}
  int error=phase_error(target_,heading_steps(i.phase));float distance=error/steps_degree;
  float max_rate=(state_==State::Homing||state_==State::Referencing)?cal_.home_rate():18.f;
  float desired=std::abs(error)<=1?0.f:std::copysign(std::fmin(max_rate,std::sqrt(72.f*std::abs(distance))),distance);
  float increment=36.f*std::min<uint64_t>(dt,50)/1000.f;velocity_+=std::fmax(-increment,std::fmin(increment,desired-velocity_));
  if(std::abs(error)<=1&&std::abs(velocity_)<.01f){
   velocity_=0;if(candidate_){referenced_=true;candidate_=false;travel_=pan_ms_=0;seen_={};missing_at_={};}
   safety_centre_=false;auto next=permission_?State::Ready:State::Halted;if(state_!=next)stage(next,i.now);
  }
  previous_phase_=i.phase;return {velocity_,velocity_!=0};
 }
};
}
