#include "control.hpp"
#include "pulse.hpp"
#include "application.hpp"
#include "hall.hpp"
#include "rx_ring.hpp"
#include "dispatch.hpp"
#include "flash_store.hpp"
#include "pins.hpp"
#include "io.hpp"
#include "hardware/pwm.h"
#include "hardware/clocks.h"
#include "hardware/irq.h"
#include "hardware/uart.h"
#include "hardware/sync.h"
#include "hardware/watchdog.h"
#include "pico/stdlib.h"
#include "pico/rand.h"
#include <cstdio>
#include <cmath>
namespace {
v1::Pulse pulse;v1::HallInput hall;v1::RxRing receive;
volatile uint32_t frequency_milli=0,updated=0,emitted_total=0;
volatile uint16_t raw_phase=0;
volatile bool direction=false,permit=false,driver_permit=false,positive_dir_high=false,timer_inhibit_latched=false;
bool previous_step=false;
void off(){gpio_put(pins::enn,1);gpio_put(pins::step,0);permit=false;frequency_milli=0;}
void uart_rx(){unsigned budget=128;while(budget--&&uart_is_readable(uart0))receive.push(char(uart_getc(uart0)));}
bool tick(repeating_timer_t*){
 uint32_t now=time_us_32();
 if(permit&&uint32_t(now-updated)>50000){timer_inhibit_latched=true;off();}
 if(!driver_permit)off();
 auto p=pulse.tick(now,permit,direction,frequency_milli);gpio_put(pins::dir,p.dir);gpio_put(pins::step,p.step);
 bool positive=p.dir==positive_dir_high;
 if(p.step&&!previous_step){int next=int(raw_phase)+(positive?1:-1);if(next<0)next+=v1::turn_steps;if(next>=v1::turn_steps)next-=v1::turn_steps;raw_phase=uint16_t(next);++emitted_total;}
 previous_step=p.step;hall.sample(now,!gpio_get(pins::home),raw_phase,emitted_total,positive);return true;
}
v1::Inputs sample(bool fast=false){
 v1::Inputs in{};auto irq=save_and_disable_interrupts();
 auto h=hall.snapshot();
 // The IRQ cannot publish a later sample between this snapshot and its clock.
 const uint64_t snapshot_us=time_us_64();
 in.phase=raw_phase;in.emitted_total=emitted_total;
 while(in.event_count<in.events.size()&&hall.pop(in.events[in.event_count]))++in.event_count;restore_interrupts(irq);
 in.now=snapshot_us/1000;
 in.sampled_at=in.now-std::min<uint64_t>(in.now,uint32_t(uint32_t(snapshot_us)-h.sampled_us)/1000);in.hall_active=h.active;in.hall_ready=h.ready;in.hall_overflow=h.overflow;return acquire(in,fast);
}
void settle_hall(){
 // Outputs are already inhibited. Wait for actual IRQ samples after startup/flash.
 auto until=time_us_64()+50000;
 while(time_us_64()<until){auto irq=save_and_disable_interrupts();bool ready=hall.snapshot().ready;restore_interrupts(irq);if(ready)return;watchdog_update();sleep_ms(1);}
}
void apply(v1::Outputs output,bool authorized){
 auto irq=save_and_disable_interrupts();
 if(!authorized||!driver_permit||timer_inhibit_latched||!output.enable||!std::isfinite(output.yaw_rate)||output.yaw_rate==0)off();
 else{direction=output.yaw_rate>0?positive_dir_high:!positive_dir_high;frequency_milli=uint32_t(std::lround(std::abs(output.yaw_rate)*v1::steps_degree*1000));permit=true;gpio_put(pins::enn,0);}
 updated=time_us_32();restore_interrupts(irq);
}
}
int main(){
 for(auto pin:{pins::enn,pins::step,pins::dir,pins::lamp,pins::led}){gpio_init(pin);gpio_put(pin,pin==pins::enn);gpio_set_dir(pin,GPIO_OUT);}
 gpio_init(pins::home);gpio_set_dir(pins::home,GPIO_IN);gpio_disable_pulls(pins::home);gpio_set_input_hysteresis_enabled(pins::home,true);
 const auto ticket=rd::take();
 if(!(ticket.valid(rd::normal)||ticket.valid(rd::trial))||ticket.bank!=rd::slot||ticket.build!=rd::release)
  rd::reset();
 off();stdio_init_all();uart_init(uart0,115200);gpio_set_function(pins::pi_tx,GPIO_FUNC_UART);gpio_set_function(pins::pi_rx,GPIO_FUNC_UART);uart_set_format(uart0,8,1,UART_PARITY_NONE);
 irq_set_exclusive_handler(UART0_IRQ,uart_rx);irq_set_enabled(UART0_IRQ,true);uart_set_irq_enables(uart0,true,false);
 repeating_timer_t timer{};updated=time_us_32();if(!add_repeating_timer_us(50,tick,nullptr,&timer)){off();while(true)tight_loop_contents();}
 init_io();FlashStore store;v1::Config cfg{};uint32_t generation=0;unsigned slot=0;store.load(cfg,generation,slot);
 watchdog_enable(250,false);
 bool driver=cfg.qualified()&&start_driver(cfg.driver,[](){watchdog_update();});
 if(ticket.kind==rd::trial){
  settle_hall();
  rd::probation(ticket,driver,[](){return sample();},[](char& value){
   auto irq=save_and_disable_interrupts();bool ok=receive.pop(value);restore_interrupts(irq);return ok;
  });
 }
 struct Hardware:v1::SetupHardware{bool set_driver(const v1::DriverConfig&c)override{return init_driver(c);}DriverReadback read_driver(const v1::DriverConfig&c)override{return driver_readback(c);}DriverStatus status()override{return driver_status();}} hardware;
 uint32_t boot=get_rand_32();v1::Commission setup(boot,cfg,store,hardware,driver);v1::Control control(boot,setup.runtime_cal());
 auto pwm=pwm_get_default_config();pwm_config_set_wrap(&pwm,999);pwm_config_set_clkdiv(&pwm,float(clock_get_hz(clk_sys))/1000000.f);gpio_set_function(pins::lamp,GPIO_FUNC_PWM);pwm_init(pwm_gpio_to_slice_num(pins::lamp),&pwm,true);pwm_set_gpio_level(pins::lamp,0);
 static v1::RawLine line;static v1::ReplyQueue replies;static v1::ReceiptCache cache;static char tx[160]{};
 unsigned used=0,sent=0;uint64_t next=0;uint32_t logged_warning=0;watchdog_update();settle_hall();
 while(true){
  auto in=sample(control.fast_sg());if(timer_inhibit_latched)control.latch_fault(v1::Timeout,in);
  unsigned budget=64;char ch=0;
  while(budget--){auto irq=save_and_disable_interrupts();bool got=receive.pop(ch);restore_interrupts(irq);if(!got)break;
   if(line.push(ch)&&!replies.full()){
    if(line.value().substr(0,3)=="U9|"){
     bool idle=!setup.active()&&!control.permitted()&&!permit&&!setup.lamp(control)&&
        gpio_get(pins::enn)&&!gpio_get(pins::step)&&!gpio_get(pins::lamp)&&
        (control.state()==v1::State::Halted||control.state()==v1::State::Unhomed);
     rd::handle(line.value(),boot,idle);continue;
    }
    char reply[128];in.now=time_us_64()/1000;auto result=v1::dispatch(line.value(),boot,setup,control,in,cache,reply,sizeof reply,off);if(result.size)replies.push(reply,result.size);
    if(result.reacquire){settle_hall();in=sample();}
   }
  }
  in.now=time_us_64()/1000;setup.poll(control,in);auto output=control.tick(in);setup.poll(control,in);output=setup.output(output);
  auto ds=driver_status();if(ds.warning_count!=logged_warning){logged_warning=ds.warning_count;std::printf("TMC_WARNING otpw count=%lu status=%08lx\n",(unsigned long)ds.warning_count,(unsigned long)ds.raw);}
  auto irq=save_and_disable_interrupts();driver_permit=in.driver_ok;positive_dir_high=setup.runtime_cal().positive_dir_high;restore_interrupts(irq);
  apply(output,setup.motor_authorized());pwm_set_gpio_level(pins::lamp,setup.lamp(control));
  // The fault has already revoked the session and disabled every output.
  // Never run probes in the movement loop or during a bench session.
  if(control.state()==v1::State::HardFault&&control.faults()==v1::Driver&&
     !setup.active()&&!control.permitted()&&!permit&&!timer_inhibit_latched&&
     setup.config().qualified()&&qualify_link(setup.config().driver,in)){
   in=sample();
   if(!timer_inhibit_latched)setup.release_driver_inhibit(control,in);
  }
  if(used==sent){if(!replies.empty()){used=unsigned(replies.pop(tx));sent=0;}else if(in.now>=next){used=unsigned(v1::telemetry(tx,sizeof tx,boot,in.now,control,in,setup.last_sequence(),setup.lamp(control)!=0));sent=0;next=in.now+100;}}
  while(sent<used&&uart_is_writable(uart0))uart_get_hw(uart0)->dr=uint8_t(tx[sent++]);watchdog_update();sleep_ms(5);
 }
}
