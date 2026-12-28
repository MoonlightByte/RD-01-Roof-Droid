#pragma once
#include "dispatch.hpp"
#include "pulse.hpp"
#include "memory_store.hpp"
#include "hardware/uart.h"
#include "hardware/adc.h"
#include <memory>
#include <string>
#include <vector>
#include <cmath>
// Boundary only: production Control/Commission/Pulse/HallInput/IO/serial code runs.
// No Pico main/IRQ/GPIO/flash or physical device is executed.
uint64_t fake_us=1000000;
bool fake_fault=true,fake_i2c_ok=true;
uint8_t fake_status=0x20,fake_reg=0;
uint16_t fake_angle=2048,fake_adc=500,fake_temp_adc=876;
unsigned fake_channel=0,fake_i2c_reads=0,fake_i2c_writes=0,fake_adc_reads=0;
bool fake_temp_enabled=false;
struct RigHardware:v1::SetupHardware {
 bool set_driver(const v1::DriverConfig&c)override{return init_driver(c);}
 DriverReadback read_driver(const v1::DriverConfig&c)override{return driver_readback(c);}
 DriverStatus status()override{return driver_status();}
};
class V2Rig {
 static inline V2Rig*current_=nullptr;
 uint64_t next_irq_=0,next_main_=0;bool previous_step_=false,dir_high_=false;
 v1::Pulse pulse_;v1::HallInput hall_;v1::RawLine line_;v1::ReceiptCache cache_;
 uint16_t raw_=0,physical_=v1::turn_steps/2;uint32_t total_=0,boot_;
 int forced_hall_=0;v1::Outputs output_{};v1::Inputs last_{};
 static void time_hook(){if(current_)current_->irq_until_now();}
 void irq_until_now(){
  while(next_irq_<=fake_us){
   auto hz=uint32_t(std::lround(std::abs(output_.yaw_rate)*v1::steps_degree*1000));
   bool electrical=output_.yaw_rate>0?dir_high_:!dir_high_;
   auto p=pulse_.tick(uint32_t(next_irq_),output_.enable,electrical,hz);
   bool positive=p.dir==dir_high_;
   if(p.step&&!previous_step_){raw_=v1::phase(int(raw_)+(positive?1:-1));physical_=v1::phase(int(physical_)+(p.dir?1:-1));++total_;}
   previous_step_=p.step;
   bool active=std::abs(v1::phase_error(0,physical_))<=200;
   if(forced_hall_>0)active=false;if(forced_hall_<0)active=true;
   hall_.sample(uint32_t(next_irq_),active,raw_,total_,positive);next_irq_+=50;
  }
 }
 v1::Inputs sample(){
  irq_until_now();auto h=hall_.snapshot();v1::Inputs i{};i.now=fake_us/1000;i.sampled_at=i.now-std::min<uint64_t>(i.now,uint32_t(uint32_t(fake_us)-h.sampled_us)/1000);i.phase=raw_;i.emitted_total=total_;i.hall_active=h.active;i.hall_ready=h.ready;i.hall_overflow=h.overflow;
  while(i.event_count<i.events.size()&&hall_.pop(i.events[i.event_count]))++i.event_count;
  return acquire(i,control&&control->fast_sg());
 }
 void main_step(){
  auto i=sample();last_=i;setup->poll(*control,i);auto o=control->tick(i);setup->poll(*control,i);output_=setup->output(o);dir_high_=setup->runtime_cal().positive_dir_high;
 }
public:
 MemoryStore&store;RigHardware hardware;
 std::unique_ptr<v1::Control>control;std::unique_ptr<v1::Commission>setup;
 unsigned off_calls=0;
 explicit V2Rig(MemoryStore&s,uint32_t boot=0x1234):boot_(boot),store(s){
  current_=this;next_irq_=fake_us;next_main_=fake_us+15000;fake_time_hook=time_hook;fake_uart_ok=true;init_io();v1::Config cfg;uint32_t gen;unsigned slot;store.load(cfg,gen,slot);dir_high_=cfg.cal.positive_dir_high;
  bool driver=cfg.qualified()&&init_driver(cfg.driver);setup=std::make_unique<v1::Commission>(boot_,cfg,store,hardware,driver);control=std::make_unique<v1::Control>(boot_,setup->runtime_cal());advance(15);
 }
 ~V2Rig(){fake_time_hook=nullptr;current_=nullptr;}
 void advance(unsigned ms){
  uint64_t end=fake_us+uint64_t(ms)*1000;
  while(fake_us<end){fake_us=std::min<uint64_t>(end,fake_us+50);irq_until_now();if(fake_us>=next_main_){next_main_=fake_us+5000;main_step();}}
 }
 std::string bytes(std::string input){
  std::string result;
  for(char ch:input)if(line_.push(ch)){
   auto i=sample();char b[128];auto reply=v1::dispatch(line_.value(),boot_,*setup,*control,i,cache_,b,sizeof b,[&]{output_={};++off_calls;});
   if(reply.size)result.append(b,reply.size);if(reply.reacquire){i=sample();dir_high_=setup->runtime_cal().positive_dir_high;}
   last_=i;setup->poll(*control,i);auto o=control->tick(i);setup->poll(*control,i);output_=setup->output(o);dir_high_=setup->runtime_cal().positive_dir_high;
  }
  return result;
 }
 std::string telemetry(){auto i=last_;i.now=now();char b[160];auto n=v1::telemetry(b,sizeof b,boot_,i.now,*control,i,setup->last_sequence(),setup->lamp(*control)!=0);return {b,n};}
 void hall_stuck(int value){forced_hall_=value;}
 void slip(int steps){physical_=v1::phase(int(physical_)+steps);}
 uint16_t physical()const{return physical_;}uint32_t emitted()const{return total_;}
 bool enabled()const{return output_.enable;}float rate()const{return output_.yaw_rate;}
 uint64_t now()const{return fake_us/1000;}
};
