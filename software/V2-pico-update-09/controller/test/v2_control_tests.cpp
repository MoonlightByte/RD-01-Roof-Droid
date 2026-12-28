#include "control.hpp"
#include "pulse.hpp"
#include <cstdio>
#include <cmath>
using namespace v1;
static unsigned checks=0;
#define C(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d %s\n",__LINE__,#x);return 1;}}while(0)
// Synthetic Hall installation only. These are not shipped calibration values.
Calibration fixture(){Calibration c;c.commissioned=c.windows_set=c.positive_dir_high=true;c.on={200,turn_steps-200};c.off={turn_steps-200,200};c.tolerance_steps=20;c.home_speed_mdeg_s=10000;return c;}
struct Rig {
 Control control;Pulse pulse;HallInput hall;Inputs i{};Outputs output{};
 uint64_t us=0;uint16_t raw=0,physical=turn_steps/2;uint32_t emitted=0,sequence=0;
 bool previous_step=false,driver=true,temperature=true,stuck_high=false,stuck_low=false,positive=true;
 bool heartbeat=true;uint64_t beat_at=0;float largest_change=0;
 explicit Rig(Calibration cal=fixture()):control(0x1234,cal){pump(10);}
 void sample(){
  auto s=hall.snapshot();i={};i.now=us/1000;i.sampled_at=i.now-uint32_t(uint32_t(us)-s.sampled_us)/1000;i.phase=raw;i.emitted_total=emitted;
  i.hall_active=s.active;i.hall_ready=s.ready;i.hall_overflow=s.overflow;i.driver_ok=driver;i.temperature_ok=temperature;i.temperature=25;
  while(i.event_count<i.events.size()&&hall.pop(i.events[i.event_count]))++i.event_count;
 }
 bool cmd(Action a,int arg=0,bool enabled=true){sample();return control.command({0x1234,++sequence,i.now+300,a,arg,enabled},i);}
 void pump(unsigned ms){
  uint64_t end=us+uint64_t(ms)*1000;
  for(;us<end;us+=50){
   uint32_t hz=uint32_t(std::lround(std::abs(output.yaw_rate)*steps_degree*1000));
   auto p=pulse.tick(uint32_t(us),output.enable,output.yaw_rate>=0,hz);
   if(p.step&&!previous_step){positive=p.dir;raw=phase(int(raw)+(positive?1:-1));physical=phase(int(physical)+(positive?1:-1));++emitted;}previous_step=p.step;
   bool active=std::abs(phase_error(0,physical))<=200;if(stuck_high)active=false;if(stuck_low)active=true;
   hall.sample(uint32_t(us),active,raw,emitted,positive);
   // Match target startup: start control only after the real sampler has settled.
   if(us>=5000&&us%5000==0){
    sample();if(heartbeat&&control.permitted()&&us/1000-beat_at>=100){beat_at=us/1000;(void)control.command({0x1234,++sequence,i.now+300,Action::Heartbeat,0,true},i);}
    float old=output.yaw_rate;output=control.tick(i);largest_change=std::fmax(largest_change,std::abs(output.yaw_rate-old));
   }
  }
 }
 bool home(){if(!cmd(Action::Enable))return false;for(unsigned n=0;n<400&&!control.referenced()&&!control.faults();++n)pump(100);return control.referenced();}
 bool arrive(unsigned timeout=30000){for(unsigned n=0;n<timeout/100&&control.state()!=State::Ready&&control.state()!=State::Halted&&!control.faults();++n)pump(100);return !control.faults();}
};
int main(){
 {auto narrow=fixture();narrow.on={10,turn_steps-10};narrow.off={turn_steps-10,10};C(!narrow.valid());narrow.home_speed_mdeg_s=1000;C(narrow.valid());C(narrow.home_rate()==1);}
 {Rig r;C(r.control.state()==State::Unhomed);C(!r.output.enable);r.pump(1000);C(!r.emitted);C(!r.control.referenced());C(r.home());C(std::abs(phase_error(0,r.physical))/steps_degree<=1);C(r.largest_change<=.1801f);
  C(r.cmd(Action::Yaw,179000));C(r.arrive());C(!r.control.faults());C(std::abs(phase_error(int(179*steps_degree),r.physical))/steps_degree<=1);
  auto old=r.emitted;C(r.cmd(Action::Yaw,181000));C(r.arrive());C(r.emitted-old<150);C(std::abs(phase_error(int(181*steps_degree),r.physical))/steps_degree<=1);
  C(r.cmd(Action::Yaw,-179000));C(r.arrive());C(r.cmd(Action::Yaw,270000));C(r.arrive());C(r.cmd(Action::Yaw,10000));C(r.arrive());C(!r.control.faults());
  r.heartbeat=false;r.pump(500);r.pump(30000);C(!r.control.faults());C(r.control.state()==State::Halted);C(std::abs(phase_error(0,r.physical))/steps_degree<=1);
 }
 {Rig r(Calibration{});C(r.control.state()==State::Uncommissioned);C(!r.cmd(Action::Enable));r.pump(1000);C(!r.emitted);}
 {Rig r;C(!r.cmd(Action::Centre));C(!r.cmd(Action::RecoverCentre));C(!r.emitted);}
 {Rig r;C(r.home());r.driver=false;r.pump(10);C(r.control.faults()&Driver);r.driver=true;C(!r.cmd(Action::Enable));r.pump(1000);C(!r.output.enable);}
 {Rig r;C(r.home());Inputs injected{};injected.now=r.us/1000;r.control.latch_fault(Reference,injected);auto old=r.emitted;r.pump(1000);C(r.control.faults()&Reference);C(!r.control.referenced());C(r.emitted==old);C(!r.cmd(Action::Heartbeat));C(r.cmd(Action::Enable));C(!(r.control.faults()&Reference));C(r.arrive(40000));C(r.control.referenced());}
 {Rig r;r.stuck_high=true;C(r.cmd(Action::Enable));r.pump(40000);C(r.control.faults()&(Sensor|Timeout));C(!r.control.referenced());r.stuck_high=false;C(!r.cmd(Action::Enable));}
 {Rig r;C(r.home());C(r.cmd(Action::Yaw,90000));C(r.arrive());for(unsigned j=0;j<12;j++){C(r.cmd(Action::Yaw,j%2?90000:170000));C(r.arrive());}C(r.control.reference_due());r.pump(9900);C(r.control.state()==State::Ready);r.pump(200);C(r.control.state()==State::Referencing);C(r.control.referenced());C(r.cmd(Action::Yaw,120000));C(r.control.state()==State::Panning);C(r.control.reference_due());C(r.arrive());C(r.cmd(Action::Yaw,350000));C(r.arrive());C(r.cmd(Action::Yaw,10000));C(r.arrive());C(!r.control.reference_due());}
 {Rig r;C(r.home());C(r.cmd(Action::Yaw,90000));C(r.arrive());r.physical=phase(int(r.physical)+100);C(r.cmd(Action::Yaw,350000));r.arrive();C(r.control.faults()&Reference);auto old=r.emitted;r.pump(2000);C(old==r.emitted);C(!r.cmd(Action::Heartbeat));C(r.cmd(Action::Enable));C(r.arrive(40000));C(r.control.referenced());}
 {Rig r;C(r.home());r.temperature=false;r.pump(10);C(!r.output.enable);auto old=r.emitted;r.temperature=true;r.pump(1000);C(r.emitted==old);C(!r.control.permitted());C(r.cmd(Action::Enable));C(r.cmd(Action::Yaw,90000));C(r.arrive());}
 std::printf("PASS %u actual Control/Pulse/HallInput synthetic-boundary checks\n",checks);
}
