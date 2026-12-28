#pragma once
#include "config.hpp"
#include "transport.hpp"
#include "io.hpp"
namespace v1 {
struct SetupHardware {
 virtual ~SetupHardware()=default;
 virtual bool set_driver(const DriverConfig&)=0;
 virtual DriverReadback read_driver(const DriverConfig&)=0;
 virtual DriverStatus status()=0;
};
class Commission {
 uint32_t boot_,seq_=0;bool have_seq_=false,active_=false,window_ack_=false,direction_ack_=false,driver_ready_=false;
 uint64_t expires_=0,keep_at_=0;Config cfg_,persisted_;Store&store_;SetupHardware&hw_;
 uint32_t confirmed_=0;unsigned sequence_=0;uint16_t lamp_=0;bool lamp_session_=false;
 // Supervised light check only. No drive permission, no writes to the
 // qualification record. An expired token cannot restart the output.
 uint32_t light_token_=0;
 uint16_t light_level_=0;
 uint64_t light_until_=0,light_limit_=0;
 bool light_ready(const Control&c,const Inputs&i)const{
   return !active_&&persisted_.qualified()&&driver_ready_&&!c.permitted()&&!c.faults()&&
     (c.state()==State::Halted||c.state()==State::Unhomed)&&i.driver_ok&&!i.driver_hot&&
     hall_health(i)&&thermal(i);
 }
 bool extra(const SetupCommand&q,unsigned first)const{for(unsigned j=first;j<6;j++)if(q.p[j])return false;return true;}
 bool safe(const Control&c)const{return !c.permitted()&&c.state()!=State::BenchScan&&c.state()!=State::Homing&&c.state()!=State::Referencing&&c.state()!=State::Panning&&c.state()!=State::Centering;}
 void end(Control&c,const Inputs&i){
  active_=window_ack_=direction_ack_=lamp_session_=false;lamp_=0;confirmed_=0;c.quiesce(i.now);cfg_=persisted_;
  if(persisted_.qualified()&&!c.faults()){driver_ready_=hw_.set_driver(persisted_.driver);if(!driver_ready_)c.latch_fault(Driver,i);}
  (void)c.configure(runtime_cal(),i.now);
 }
public:
 Commission(uint32_t boot,Config cfg,Store&s,SetupHardware&h,bool driver_ready):boot_(boot),driver_ready_(driver_ready),cfg_(cfg),persisted_(cfg),store_(s),hw_(h){}
 const Config&config()const{return cfg_;}
 Calibration runtime_cal()const{auto c=cfg_.cal;c.commissioned=active_?window_ack_&&cfg_.parameters():persisted_.qualified();return c;}
 bool release_driver_inhibit(Control&c,const Inputs&i){
  if(active_||!persisted_.qualified()||hw_.status().recovery.phase!=RecoveryStatus::Restored)return false;
  if(!c.release_driver_inhibit(i))return false;
  driver_ready_=true;return true;
 }
 bool motor_authorized()const{return driver_ready_&&(active_||persisted_.qualified());}
 void cancel_light(){light_token_=0;light_level_=0;light_until_=light_limit_=0;}
 bool lamp_allowed()const{return !active_&&persisted_.qualified()&&persisted_.evidence==all_evidence;}
 uint16_t lamp(const Control&c)const{
   if(light_level_&&!active_&&!c.faults()&&!c.permitted())return light_level_;
   if(active_)return lamp_session_?lamp_:0;
   return lamp_allowed()&&c.lamp()?1000:0;
 }
 uint32_t record_code()const{auto c=cfg_;c.cal.commissioned=false;auto r=encode_config(c,0);return crc32(r.data(),92);}
 unsigned sequence_stage()const{return sequence_;}
 bool active()const{return active_;}
 uint32_t last_sequence()const{return have_seq_?seq_:0;}
 void poll(Control&c,const Inputs&i){
  if(light_level_&&(i.now>=light_until_||i.now>=light_limit_||!light_ready(c,i)))cancel_light();
  if(active_&&(i.now>=expires_||i.now<keep_at_||i.now-keep_at_>1000||c.faults())){end(c,i);return;}
  c.bench_authority(active_,i.now);
  if(!active_||!window_ack_||!c.referenced())return;
  if(c.state()==State::Ready){
   auto near=[&](float target){float e=std::fmod(c.yaw(i.phase)-target+540.f,360.f)-180.f;return std::abs(e)<=1;};
   if(sequence_==1&&near(0))sequence_=2;
   else if(sequence_==3&&near(90))sequence_=4;
   else if(sequence_==5&&near(0))sequence_=6;
   else if(sequence_==7&&near(270))sequence_=8;
   else if(sequence_==9&&near(0))sequence_=10;
  }
 }
 Outputs output(Outputs o)const{return motor_authorized()?o:Outputs{};}
 size_t handle(const SetupCommand&q,Control&c,const Inputs&i,char*out,size_t cap){
  if(q.boot!=boot_||q.sequence>0x7fffffffu||(have_seq_&&q.sequence<=seq_)||q.deadline<i.now||q.deadline-i.now>500)return 0;
  seq_=q.sequence;have_seq_=true;bool ok=false;unsigned page=0;std::array<int64_t,8>v{};
  poll(c,i);
  if(q.op=="READ"&&q.p[0]>=0&&q.p[0]<=15&&extra(q,1)){
   ok=true;page=unsigned(q.p[0]);auto d=hw_.status();
   if(page==0)v={active_,runtime_cal().valid(),persisted_.qualified(),int(c.state()),c.faults(),int(c.scan_data(false).done)|(int(c.scan_data(true).done)<<1),cfg_.evidence,sequence_};
   if(page==1)v={cfg_.cal.windows_set,cfg_.cal.on[0],cfg_.cal.off[0],cfg_.cal.on[1],cfg_.cal.off[1],cfg_.cal.tolerance_steps,cfg_.cal.home_speed_mdeg_s,cfg_.cal.approach_positive};
   if(page==2)v={cfg_.driver.address,cfg_.driver.rsense_milliohm,cfg_.driver.run_ma,cfg_.driver.hold_ma,cfg_.driver.microsteps,cfg_.driver.stealth,cfg_.driver.scale(cfg_.driver.run_ma),cfg_.driver.scale(cfg_.driver.hold_ma)};
   if(page==3)v={i.hall_active,i.hall_ready,i.hall_overflow,int64_t(std::min<uint64_t>(60000,i.now>=i.sampled_at?i.now-i.sampled_at:60000)),i.phase,i.emitted_total,c.referenced(),c.referenced()?int64_t(std::lround(c.yaw(i.phase)*1000)):-1};
   if(page==4){if(!safe(c))ok=false;else{auto r=hw_.read_driver(cfg_.driver);v={r.gconf,r.chopconf,r.pwmconf,r.ifcnt,r.ok,cfg_.driver.currents(),record_code(),cfg_.cal.positive_dir_high};ok=r.ok;}}
   // Revision, curve, max speed, peak acceleration, travel, timeout, current codes.
   if(page==13){
    const auto&f=d.first_bus;
    v={int(f.kind),f.reg,f.received,f.echo,int64_t(f.at_ms),lamp_allowed(),lamp_session_&&active_,5};
   }
   if(page==14){
    const auto&b=d.startup;
    const auto&f=b.first_wait;
    v={b.probes,b.configured,b.finished_ms,int(f.kind),f.reg,f.received,f.echo,int64_t(f.at_ms)};
   }
   if(page==15){
    const auto&r=d.recovery;
    v={int(r.phase),r.samples,r.count,int(r.cause.kind),r.cause.reg,int64_t(r.cause.at_ms),
       int64_t(r.restored_ms),r.cause.received};
   }
   if(page==12)v={9,1,18,12,sweep_steps,sweep_timeout_ms,15,9};
   if(page==11){
    const auto&g=c.guard();const auto&p=g.profile;
    v={p.speed,p.rise,p.brake,p.floor,p.confirm,g.streak,g.reason,g.last_sg};
   }
   if(page==10){
    const auto&e=c.estimate();
    v={i.phase,i.emitted_total,e.centre(),e.passes(),e.position(i.phase),
       active_,c.state()==State::Panning,
       int(i.hall_active)|(int(hall_health(i))<<1)|(int(cfg_.cal.positive_dir_high)<<2)};
   }
   if(page==9){
    const auto& first=c.first_fault();
    v={first.bit!=0,int64_t(first.now),int64_t(first.sampled_at),first.ready,first.overflow,first.phase,first.emitted_total,first.bit};
   }
   if(page==8){
    DriverReadback r{};
    if(safe(c))r=hw_.read_driver(cfg_.driver);else r.cause=ReadCause::Unsafe;
    v={r.gconf,r.chopconf,r.pwmconf,r.ifcnt,r.ok,r.valid_mask,r.failed_reg,int(r.cause)};
    ok=r.ok;
   }
   if(page==5||page==6){const auto&s=c.scan_data(page==6);v={s.done,s.on,s.off,s.on_count,s.off_count,active_,window_ack_,direction_ack_};}
   if(page==7)v={d.raw,d.warning_count,d.ok,d.ot_latched,d.communication_latched,d.sg_result,d.sg_ok,int64_t(std::min<uint64_t>(60000,i.now>=d.sg_at?i.now-d.sg_at:60000))};
  }else if(q.op=="LIGHT"&&extra(q,2)){
   // A new session uses token zero. Renew only with the original
   // sequence. READ and motion heartbeats never keep the light on.
   if(q.p[0]==0&&q.p[1]==0){cancel_light();ok=true;}
   else if(q.p[0]>0&&q.p[0]<=1000&&q.sequence&&q.p[1]==light_token_&&light_ready(c,i)){
    if(!light_token_){light_token_=q.sequence;light_limit_=i.now+30000;}
    light_level_=uint16_t(q.p[0]);light_until_=i.now+900;ok=true;
   }
   v={light_level_,light_token_,0,0,0,0,0,0};
  }else if(q.op=="BEGIN"&&q.p[0]==1&&(q.p[1]==1||q.p[1]==2)&&extra(q,2)&&safe(c)&&!c.faults()&&!active_&&hall_health(i)&&thermal(i)){
   cancel_light();c.quiesce(i.now);cfg_=persisted_;cfg_.cal=Calibration{};cfg_.evidence=0;confirmed_=0;sequence_=0;lamp_=0;c.reset_scans();
   driver_ready_=hw_.set_driver(cfg_.driver);ok=driver_ready_;if(ok){lamp_session_=q.p[1]==2;active_=true;expires_=i.now+600000;keep_at_=i.now;window_ack_=direction_ack_=false;c.configure(runtime_cal(),i.now);c.bench_authority(true,i.now);}else c.latch_fault(Driver,i);
  }else if(q.op=="KEEP"&&active_&&extra(q,0)){keep_at_=i.now;c.keep_estimate(i.now);ok=true;if(c.permitted())ok=c.command({boot_,q.sequence,q.deadline,Action::Heartbeat,0,true},i);
  }else if(q.op=="ABORT"&&extra(q,0)){cancel_light();end(c,i);ok=true;
  }else if(active_&&!window_ack_&&direction_ack_&&driver_ready_&&!persisted_.qualified()&&
             q.op=="TRACK"&&extra(q,3)&&q.p[0]>=0&&q.p[0]<turn_steps&&
             q.p[1]==i.phase&&q.p[2]==i.emitted_total&&safe(c)&&i.now-keep_at_<=500){
   ok=c.seed_estimate(i,uint16_t(q.p[0]));
  }else if(active_&&!window_ack_&&direction_ack_&&driver_ready_&&!persisted_.qualified()&&
             ((q.op=="AIM"&&q.p[0]>=0&&q.p[0]<turn_steps)||
              (q.op=="SWEEP"&&q.p[0]>=-sweep_steps&&q.p[0]<=sweep_steps&&q.p[0]!=0&&q.p[1]!=0))&&
             i.now-keep_at_<=500){
   bool range=true;
   for(unsigned j=1;j<6;j++)if(q.p[j]<0||q.p[j]>1023)range=false;
   if(range){
    DriveProfile p;
    if(!extra(q,1))p={int(q.p[1]),int(q.p[2]),int(q.p[3]),int(q.p[4]),int(q.p[5])};
    ok=q.op=="SWEEP"?c.bench_sweep(i,int(q.p[0]),p):c.bench_aim(i,uint16_t(q.p[0]),p);
   }
  }else if(c.estimate().seeded()){
   // No SCAN, configuration changes, qualification or flash during an estimated session.
   ok=false;
  }else if(active_&&q.op=="DIRECTION"&&(q.p[0]==0||q.p[0]==1)&&extra(q,1)&&safe(c)){
   cfg_.cal=Calibration{};cfg_.cal.positive_dir_high=q.p[0];cfg_.evidence=0;confirmed_=0;sequence_=0;window_ack_=false;direction_ack_=true;c.reset_scans();ok=c.configure(runtime_cal(),i.now);
  }else if(active_&&q.op=="DRIVER"&&extra(q,6)&&safe(c)){
   auto d=cfg_.driver;bool bounds=q.p[0]==0&&q.p[1]==110&&q.p[2]==500&&q.p[3]==300&&q.p[4]==8&&q.p[5]==1;
   if(bounds){d.run_ma=q.p[2];d.hold_ma=q.p[3];if(d.valid()){driver_ready_=hw_.set_driver(d);ok=driver_ready_;if(ok){cfg_.driver=d;confirmed_=0;sequence_=0;cfg_.evidence=0;}else c.latch_fault(Driver,i);}}
  }else if(active_&&q.op=="SCAN"&&(q.p[0]==1||q.p[0]==-1)&&extra(q,1)&&direction_ack_&&safe(c)&&driver_ready_){
   window_ack_=false;cfg_.cal.windows_set=false;cfg_.evidence=0;confirmed_=0;sequence_=0;c.configure(runtime_cal(),i.now);c.bench_authority(true,i.now);ok=c.begin_scan(int(q.p[0]),i);
  }else if(active_&&q.op=="WINDOWS"&&safe(c)&&direction_ack_&&q.p[0]>0&&q.p[0]<=turn_steps/360&&q.p[1]>0&&q.p[1]<=15000&&(q.p[2]==0||q.p[2]==1)&&q.p[3]==1&&q.p[4]==1&&extra(q,5)){
   auto n=c.scan_data(false),p=c.scan_data(true);if(n.done&&p.done&&n.on_count==1&&n.off_count==1&&p.on_count==1&&p.off_count==1){
    bool approach=q.p[2];auto selected=approach?p:n;int width=approach?phase(int(selected.off)-selected.on):phase(int(selected.on)-selected.off);
    uint16_t centre=phase(int(selected.on)+(approach?1:-1)*width/2);cfg_.cal.on={phase(int(n.on)-centre),phase(int(p.on)-centre)};cfg_.cal.off={phase(int(n.off)-centre),phase(int(p.off)-centre)};
    cfg_.cal.windows_set=true;cfg_.cal.tolerance_steps=q.p[0];cfg_.cal.home_speed_mdeg_s=q.p[1];cfg_.cal.approach_positive=approach;window_ack_=cfg_.parameters();confirmed_=0;sequence_=0;cfg_.evidence=0;ok=window_ack_&&c.configure(runtime_cal(),i.now);
   }
  }else if(active_&&window_ack_&&q.op=="MOVE"&&q.p[0]>=1&&q.p[0]<=5&&q.p[1]>=-360000&&q.p[1]<=360000&&extra(q,2)){
   Action a=q.p[0]==1?Action::Enable:q.p[0]==2?Action::Yaw:q.p[0]==3?Action::Centre:q.p[0]==4?Action::RecoverCentre:Action::Stop;
   if(a==Action::Yaw||q.p[1]==0){ok=c.command({boot_,q.sequence,q.deadline,a,int32_t(q.p[1]),true},i);
    if(ok){if(a==Action::Enable&&sequence_==0)sequence_=1;else if(a==Action::Yaw&&q.p[1]==90000&&sequence_==2)sequence_=3;else if(a==Action::Centre&&sequence_==4)sequence_=5;else if(a==Action::Yaw&&q.p[1]==270000&&sequence_==6)sequence_=7;else if(a==Action::Centre&&sequence_==8)sequence_=9;else if(sequence_!=10)sequence_=0;}
   }
  }else if(active_&&window_ack_&&q.op=="LAMP"&&(q.p[0]==0||lamp_session_)&&q.p[0]>=0&&q.p[0]<=1000&&extra(q,1)){lamp_=q.p[0];ok=true;
  }else if(active_&&window_ack_&&q.op=="EVIDENCE"&&lamp_==0&&q.p[0]==(lamp_session_?all_evidence:motion_evidence)&&extra(q,1)&&sequence_==10&&safe(c)&&c.state()==State::Halted){cfg_.evidence=uint8_t(q.p[0]);confirmed_=0;ok=true;
  }else if(active_&&q.op=="CONFIRM"&&q.p[0]>=0&&uint64_t(q.p[0])==record_code()&&q.p[1]==1&&extra(q,2)&&cfg_.parameters()&&lamp_==0&&cfg_.evidence==(lamp_session_?all_evidence:motion_evidence)&&sequence_==10&&safe(c)&&c.state()==State::Halted){confirmed_=record_code();ok=true;
  }else if(active_&&q.op=="FINISH"&&extra(q,0)&&confirmed_&&confirmed_==record_code()&&cfg_.parameters()&&lamp_==0&&cfg_.evidence==(lamp_session_?all_evidence:motion_evidence)&&sequence_==10&&safe(c)&&c.state()==State::Halted){
   c.quiesce(i.now);auto qualified=cfg_;qualified.cal.commissioned=true;ok=store_.save(qualified);if(ok){persisted_=cfg_=qualified;active_=window_ack_=lamp_session_=false;lamp_=0;confirmed_=0;c.configure(runtime_cal(),i.now);}
  }
  int len=std::snprintf(out,cap,"RV2|S|%08x|%u|%u|%u|%lld|%lld|%lld|%lld|%lld|%lld|%lld|%lld",unsigned(boot_),unsigned(q.sequence),unsigned(ok),page,(long long)v[0],(long long)v[1],(long long)v[2],(long long)v[3],(long long)v[4],(long long)v[5],(long long)v[6],(long long)v[7]);
  return finish_line(out,cap,len);
 }
};
}
