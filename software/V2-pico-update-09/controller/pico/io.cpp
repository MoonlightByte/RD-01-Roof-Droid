#include "io.hpp"
#include "pins.hpp"
#include "commissioning.hpp"
#include "tmc.hpp"
#include "bme280.h"
#include "hardware/adc.h"
#include "hardware/i2c.h"
#include "hardware/uart.h"
#include "pico/stdlib.h"
#include <algorithm>
namespace {
uint8_t driver_address=0;DriverStatus monitor;
bool setup_started=false,invalid_bus=false,had_reply=false;
uint8_t configured_counter=0;
uint64_t last_link_check=0;v1::Inputs latest;
bme280_dev bme{};bool bme_ok=false;float temp=0;uint64_t temp_at=0;bool pending=false;uint64_t shot_at=0;
bool read_reg(uint8_t addr,uint8_t reg,uint8_t*data,size_t n){return i2c_write_timeout_us(i2c0,addr,&reg,1,true,1000)==1&&i2c_read_timeout_us(i2c0,addr,data,n,false,2000)==int(n);}
int8_t bread(uint8_t reg,uint8_t*d,uint32_t n,void*){return read_reg(installation::bme_address,reg,d,n)?0:-1;}
int8_t bwrite(uint8_t reg,const uint8_t*d,uint32_t n,void*){if(n>32)return -1;uint8_t b[33];b[0]=reg;std::copy(d,d+n,b+1);return i2c_write_timeout_us(i2c0,installation::bme_address,b,n+1,false,2000)==int(n+1)?0:-1;}
void delay(uint32_t u,void*){sleep_us(u);}
// UART1 has one owner (main). No interrupt masking or change to UART0.
// At 115200: release 4 bits, error recovery 12 bits, partial-frame reset >63 bits.
// A write has no response proving a complete datagram. Allow reset + recovery.
constexpr uint32_t reply_idle_us=150, recovery_us=700;
uint64_t bus_free_at=0;
void reserve_bus(uint32_t us){bus_free_at=time_us_64()+us+1; /* timer quantization */}
bool transmit(const uint8_t* bytes,size_t n){
 const auto deadline=time_us_64()+2000;
 while(true){
  const auto now=time_us_64();
  if(now>=deadline)return false;
  if(now<bus_free_at){sleep_us(uint32_t(bus_free_at-now));continue;}
  // Discard echo or late input. A byte still arriving after the guard restarts recovery.
  if(!uart_is_readable(uart1))break;
  do{
   (void)uart_getc(uart1);
   reserve_bus(recovery_us);
   if(time_us_64()>=deadline)return false;
  }while(uart_is_readable(uart1));
 }
 uart_write_blocking(uart1,bytes,n);
 uart_tx_wait_blocking(uart1);
 reserve_bus(recovery_us);
 return true;
}
bool bus_failed(BusFault::Kind kind,uint8_t reg,uint16_t count=0,bool echo=false){
 if(kind!=BusFault::Silent&&kind!=BusFault::EchoOnly)invalid_bus=true;
 monitor.recovery.samples=0;
 if(monitor.first_bus.kind==BusFault::None)
  monitor.first_bus={kind,reg,count,echo,time_us_64()/1000};
 return false;
}
bool read_tmc(uint8_t reg,uint32_t&v,ReadCause* cause=nullptr){
 if(cause)*cause=ReadCause::Timeout;
 auto b=v1::tmc_read(driver_address,reg);
 if(!transmit(b.data(),b.size()))return bus_failed(BusFault::Transmit,reg);
 uint16_t count=0;bool echo=true,bad_crc=false;
 uint8_t window[8]{};size_t used=0;auto until=time_us_64()+10000;
 while(time_us_64()<until){
  if(!uart_is_readable(uart1))continue;
  uint8_t ch=uint8_t(uart_getc(uart1));
  if(count<b.size()&&ch!=b[count])echo=false;
  ++count;
  if(used==8){std::move(window+1,window+8,window);used=7;}window[used++]=ch;
  if(used!=8||window[0]!=5||window[1]!=255||window[2]!=(reg&127))continue;
  if(v1::tmc_reply(window,8,reg,v)){
   reserve_bus(reply_idle_us);
   if(cause)*cause=ReadCause::None;
   return true;
  }
  bad_crc=true;
  if(cause)*cause=ReadCause::Crc; // keep looking until original deadline
 }
 reserve_bus(recovery_us);
 echo=echo&&count>=b.size();
 return bus_failed(bad_crc?BusFault::BadCrc:!count?BusFault::Silent:
                   echo&&count==b.size()?BusFault::EchoOnly:BusFault::Unexpected,reg,count,echo);
}
bool write_tmc(uint8_t reg,uint32_t v){
 auto b=v1::tmc_write(driver_address,reg,v);
 if(!transmit(b.data(),b.size()))return bus_failed(BusFault::Transmit,reg);
 for(size_t j=0;j<b.size()&&uart_is_readable(uart1);++j)(void)uart_getc(uart1);
 reserve_bus(recovery_us);
 return true;
}
}
void init_io(){
 adc_init();adc_set_temp_sensor_enabled(true);i2c_init(i2c0,100000);gpio_set_function(pins::sda,GPIO_FUNC_I2C);gpio_set_function(pins::scl,GPIO_FUNC_I2C);gpio_disable_pulls(pins::sda);gpio_disable_pulls(pins::scl);
 uart_init(uart1,115200);gpio_set_function(pins::tmc_tx,GPIO_FUNC_UART);gpio_set_function(pins::tmc_rx,GPIO_FUNC_UART);uart_set_format(uart1,8,1,UART_PARITY_NONE);reserve_bus(recovery_us);
 if(installation::bme_present){bme.intf=BME280_I2C_INTF;bme.read=bread;bme.write=bwrite;bme.delay_us=delay;
  bme_ok=bme280_init(&bme)==BME280_OK;bme280_settings s{};s.osr_t=s.osr_p=s.osr_h=BME280_OVERSAMPLING_1X;
  bme_ok=bme_ok&&bme280_set_sensor_settings(BME280_SEL_ALL_SETTINGS,&s,&bme)==BME280_OK;
 }
}
DriverReadback driver_readback(const v1::DriverConfig&cfg){
 driver_address=cfg.address;DriverReadback r{};
 if(!cfg.valid()){r.cause=ReadCause::InvalidConfig;return r;}
 auto field=[&](uint8_t reg,uint32_t& value,unsigned bit){
  if(!read_tmc(reg,value,&r.cause)){r.failed_reg=reg;return false;}
  r.valid_mask|=bit;
  return true;
 };
 r.ok=field(0,r.gconf,1)&&field(0x6c,r.chopconf,2)&&field(0x70,r.pwmconf,4)&&field(2,r.ifcnt,8);
 r.ok=r.ok&&r.gconf==cfg.gconf()&&r.chopconf==cfg.chopconf()&&r.pwmconf==cfg.pwmconf();return r;
}
bool init_driver(){return false;} // erased/uncommissioned legacy call never writes a driver
bool init_driver(const v1::DriverConfig&cfg){
 if(!cfg.valid()||monitor.ot_latched||monitor.communication_latched)return false;driver_address=cfg.address;uint32_t before=0,after=0;
 if(!read_tmc(2,before))return false;
 setup_started=true;
 if(!write_tmc(0,cfg.gconf())||!write_tmc(0x6c,cfg.chopconf())||!write_tmc(0x10,cfg.currents())||!write_tmc(0x70,cfg.pwmconf()))return false;
 bool good=read_tmc(2,after);
 if(good&&uint8_t(after-before)!=4)good=bus_failed(BusFault::Counter,2);
 if(good&&!driver_readback(cfg).ok)good=bus_failed(BusFault::Configuration,255);
 monitor.active=good;
 if(good)configured_counter=uint8_t(after);
 if(good){uint32_t status=0;monitor.at=time_us_64()/1000;monitor.ok=read_tmc(0x6f,status);if(monitor.ok){monitor.raw=status;monitor.ot_latched|=(status&2)!=0;if(status&1){monitor.warning_seen=true;++monitor.warning_count;}}else monitor.communication_latched=true;}
 return good&&monitor.ok&&!monitor.ot_latched&&!monitor.communication_latched;
}
// Once, before command handling. ENN is high and STEP and lamps are off.
// Only an absent response to the initial read-only IFCNT probe is eligible
// for waiting. A bad frame, a changed counter or any setup failure is final.
bool start_driver(const v1::DriverConfig&cfg,void (*feed)()){
 if(!cfg.valid()||monitor.active||monitor.startup.probes)return false;
 auto& boot=monitor.startup;
 driver_address=cfg.address;
 const auto until=time_us_64()+1800000;
 for(unsigned i=0;i<4;i++){feed();sleep_us(50000);}
 bool have_counter=false;
 uint32_t previous=0;
 while(time_us_64()+15000<until&&boot.probes<32){
  feed();
  uint32_t counter=0;
  ++boot.probes;
  if(read_tmc(2,counter)){
   if(counter>255||(have_counter&&counter!=previous)){
    bus_failed(BusFault::Counter,2);break;
   }
   if(have_counter){
    // Exactly one normal setup, including a fresh IFCNT check, all four
    // writes, counter delta, configuration readback and driver status.
    boot.configured=init_driver(cfg);
    break;
   }
   had_reply=true;previous=counter;
   have_counter=true;
  }else{
   auto& f=monitor.first_bus;
   if(have_counter||f.reg!=2||(f.kind!=BusFault::Silent&&f.kind!=BusFault::EchoOnly))break;
   if(boot.first_wait.kind==BusFault::None)boot.first_wait=f;
   // Preserve the first wait on page 14. Page 13 reports terminal errors.
   if(time_us_64()+65000>=until||boot.probes==32)break;
   f=BusFault{};
  }
  sleep_us(50000);
 }
 if(!boot.configured&&monitor.first_bus.kind==BusFault::None&&!monitor.ot_latched){
  monitor.first_bus=boot.first_wait;
 if(monitor.first_bus.kind==BusFault::None)bus_failed(BusFault::Silent,2);
 }
 boot.finished_ms=uint32_t(time_us_64()/1000);
 return boot.configured;
}
// Recovery is strictly disarmed. A silent wire may return after the startup
// window (e.g. USB removal) or interrupt one status read during operation.
// Never retry a partial configuration, a corrupted packet or a changed driver.
bool qualify_link(const v1::DriverConfig& cfg,const v1::Inputs& in){
 auto& r=monitor.recovery;
 if(r.phase==RecoveryStatus::Locked)return false;
 const auto lock=[&](){r.phase=RecoveryStatus::Locked;return false;};
 const auto&f=monitor.first_bus;
 const bool cold=!setup_started&&!had_reply&&!monitor.active&&f.reg==2;
 const bool running=monitor.active&&monitor.communication_latched&&(f.reg==0x6f||f.reg==0x41);
 if(!cfg.valid()||(!cold&&!running)||invalid_bus||monitor.ot_latched||monitor.warning_seen||
    (f.kind!=BusFault::Silent&&f.kind!=BusFault::EchoOnly))return lock();
 if(r.phase==RecoveryStatus::Idle||r.phase==RecoveryStatus::Restored){
  if(r.count&&in.now-r.restored_ms<60000)return lock();
  r.phase=RecoveryStatus::Waiting;r.samples=0;last_link_check=in.now;
 }
 if(!v1::hall_health(in)||!v1::thermal(in)||in.driver_hot)return lock();
 if(in.now-last_link_check<500)return false;
 last_link_check=in.now;
 // Each check requires the complete tuple, a read-only status report and
 // a quiet, stationary driver. Any missing reply restarts the stable period.
 const auto regs=driver_readback(cfg);
 if(regs.valid_mask!=15||invalid_bus){
  if(invalid_bus)return lock();
  r.phase=RecoveryStatus::Waiting;r.samples=0;return false;
 }
 if(cold){
  const bool carrier=regs.gconf==0x101u&&regs.chopconf==0x15010053u&&regs.pwmconf==0xc80d0e24u;
  const bool defaults=regs.gconf==0x101u&&regs.chopconf==0x10000053u&&regs.pwmconf==0xc10d0024u;
  if(regs.ifcnt||(!carrier&&!defaults))return lock();
 }else if(!regs.ok||regs.ifcnt!=configured_counter)return lock();
 uint32_t raw=0;
 if(!read_tmc(0x6f,raw)){
  if(invalid_bus)return lock();
  r.phase=RecoveryStatus::Waiting;r.samples=0;return false;
 }
 if(raw&0x3fu)return lock();
 if(!(raw&0x80000000u)){r.samples=0;r.phase=RecoveryStatus::Waiting;return false;}
 r.phase=RecoveryStatus::Checking;
 if(++r.samples<10)return false;
 // Late cold start may perform the original setup exactly once. A running
 // driver must still have the original settings and receives no writes.
 if(cold&&!init_driver(cfg))return lock();
 if(!monitor.active||!monitor.ok||monitor.ot_latched||monitor.warning_seen||invalid_bus)return lock();
 monitor.communication_latched=false;monitor.raw=raw;monitor.at=in.now;
 r.cause=monitor.first_bus;monitor.first_bus=BusFault{};
 r.phase=RecoveryStatus::Restored;r.restored_ms=in.now;
 if(r.count<65535)++r.count;
 return true;
}
DriverStatus driver_status(){return monitor;}
v1::Inputs raw_snapshot(){return latest;}
v1::Inputs acquire(v1::Inputs i,bool fast_sg){
 auto now=time_us_64()/1000;
 if(monitor.active&&(now<monitor.at||now-monitor.at>=100)){
  uint32_t status=0;bool was_warning=monitor.ok&&(monitor.raw&1);monitor.at=now;monitor.ok=read_tmc(0x6f,status);
  if(monitor.ok){monitor.raw=status;monitor.ot_latched|=(status&2)!=0;if((status&1)&&!was_warning){monitor.warning_seen=true;++monitor.warning_count;}}
  else monitor.communication_latched=true;
 }
 i.driver_ok=monitor.active&&monitor.ok&&!monitor.ot_latched&&!monitor.communication_latched;
 if(monitor.active&&(!monitor.sg_at||now-monitor.sg_at>=(fast_sg?50u:250u))){
  uint32_t sg=0;monitor.sg_ok=read_tmc(0x41,sg);monitor.sg_at=now;if(monitor.sg_ok)monitor.sg_result=sg&1023;
 }
 i.driver_cs=(monitor.raw>>16)&31;i.driver_hot=monitor.raw&1;
 i.sg_time=monitor.sg_at;i.sg_value=monitor.sg_result;
 i.sg_io_error=monitor.sg_at&&!monitor.sg_ok;
 i.sg_valid=monitor.sg_ok&&i.driver_ok&&(monitor.raw&0xc0000000u)==0x40000000u;
 if(bme_ok){
  if(pending&&now-shot_at>=12){uint8_t status=0;
   if(!read_reg(installation::bme_address,0xf3,&status,1)){bme_ok=false;pending=false;}
   else if(!(status&8)){bme280_data data{};bme_ok=bme280_get_sensor_data(BME280_ALL,&data,&bme)==BME280_OK&&std::isfinite(data.temperature);if(bme_ok){temp=float(data.temperature);temp_at=shot_at;}pending=false;}
   else if(now-shot_at>40){bme_ok=false;pending=false;}
  }
  if(bme_ok&&!pending&&now-shot_at>=50){pending=bme280_set_sensor_mode(BME280_POWERMODE_FORCED,&bme)==BME280_OK;shot_at=now;if(!pending)bme_ok=false;}
 }
 if(installation::bme_present){i.temperature=temp;i.temperature_ok=bme_ok&&temp_at&&now>=temp_at&&now-temp_at<=90;}
 else {adc_select_input(4);(void)adc_read();unsigned t=0;for(unsigned j=0;j<16;j++)t+=adc_read();uint16_t raw_temp=uint16_t((t+8)/16);i.temperature=v1::chip_temperature(raw_temp);i.temperature_ok=raw_temp>0&&raw_temp<4095&&std::isfinite(i.temperature);i.onchip_temperature=true;}
 i.now=time_us_64()/1000;latest=i;return i;
}
