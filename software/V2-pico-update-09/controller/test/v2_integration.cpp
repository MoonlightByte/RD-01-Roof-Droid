#include "v2_rig.hpp"
#include <iostream>
#include <stdexcept>
static unsigned checks=0;static uint32_t seq=0;
#define C(x) do{++checks;if(!(x))throw std::runtime_error(std::string("FAIL ")+std::to_string(__LINE__)+" "+#x);}while(0)
static std::string setup(V2Rig&r,const char*op,std::initializer_list<int64_t>args={}){
 char b[128];std::array<int64_t,6>a{};std::copy(args.begin(),args.end(),a.begin());
 int n=std::snprintf(b,sizeof b,"RV2|K|00001234|%u|%llu|%s|%lld|%lld|%lld|%lld|%lld|%lld",++seq,(unsigned long long)r.now()+300,op,(long long)a[0],(long long)a[1],(long long)a[2],(long long)a[3],(long long)a[4],(long long)a[5]);
 auto z=v1::finish_line(b,sizeof b,n);auto reply=r.bytes({b,z});C(reply.find("|1|0|")!=std::string::npos||std::string(op)=="READ");return reply;
}
static void step(V2Rig&r,unsigned ms){for(unsigned n=0;n<ms;n+=100){setup(r,"KEEP");r.advance(std::min(100u,ms-n));}}
static void scan(V2Rig&r,int dir){setup(r,"SCAN",{dir});for(unsigned n=0;n<350&&!r.control->faults()&&r.control->state()==v1::State::BenchScan;n++)step(r,100);C(!r.control->faults());C(r.control->state()!=v1::State::BenchScan);C(r.control->scan_data(dir>0).done);}
static void arrive(V2Rig&r,unsigned max=40000){for(unsigned n=0;n<max/100&&!r.control->faults()&&r.control->state()!=v1::State::Ready;n++)step(r,100);C(!r.control->faults());C(r.control->state()==v1::State::Ready);}
int main(int argc,char**argv){try{
 MemoryStore store;V2Rig r(store);C(argc==2);std::string mode=argv[1];C(!r.enabled());C(r.control->state()==v1::State::Uncommissioned);C(!r.emitted());
 if(mode=="crc"){
   fake_uart_corrupt=true;
   C(!init_driver(v1::DriverConfig{}));
   auto fault=driver_status().first_bus;
   C(fault.kind==BusFault::BadCrc&&fault.reg==2&&fault.received==12&&fault.echo);
   fake_uart_ok=false;driver_readback(v1::DriverConfig{});
   C(driver_status().first_bus.kind==BusFault::BadCrc);return 0;
 }
 setup(r,"BEGIN",{1,mode=="full"?2:1});setup(r,"DIRECTION",{1});C(r.setup->active());
 if(mode=="session"){r.advance(1100);C(!r.setup->active());C(!r.enabled());C(!r.setup->runtime_cal().valid());}
 else if(mode=="driver"){setup(r,"SCAN",{1});fake_uart_ok=false;r.advance(200);C(r.control->faults()&v1::Driver);fake_uart_ok=true;C(!init_driver(v1::DriverConfig{}));C(driver_status().communication_latched);C(driver_status().first_bus.kind==BusFault::Silent);C(!r.enabled());}
 else if(mode=="ot"){setup(r,"SCAN",{1});fake_registers[0x6f]=1;r.advance(150);C(driver_status().warning_count>0);C(!r.control->faults());fake_registers[0x6f]=2;r.advance(150);C(r.control->faults()&v1::Driver);C(driver_status().ot_latched);fake_registers[0x6f]=0;init_io();C(!init_driver(v1::DriverConfig{}));C(!r.enabled());v1::Control recreated(0x1234,{});C(driver_status().ot_latched);C(!recreated.referenced());}
 else if(mode=="sensor"){r.hall_stuck(1);setup(r,"SCAN",{1});for(unsigned n=0;n<350&&!r.control->faults();++n)step(r,100);C(r.control->faults()&v1::Sensor);C(!r.enabled());C(!r.control->referenced());}
 else {
  scan(r,-1);scan(r,1);setup(r,"WINDOWS",{20,10000,1,1,1});C(r.setup->runtime_cal().valid());
  setup(r,"MOVE",{1});arrive(r);C(r.control->referenced());C(r.setup->sequence_stage()==2);
  setup(r,"MOVE",{2,90000});arrive(r);C(r.setup->sequence_stage()==4);
  setup(r,"MOVE",{3});arrive(r);C(r.setup->sequence_stage()==6);
  setup(r,"MOVE",{2,270000});arrive(r);C(r.setup->sequence_stage()==8);
  setup(r,"MOVE",{3});arrive(r);C(r.setup->sequence_stage()==10);
  setup(r,"MOVE",{5});setup(r,"EVIDENCE",{mode=="full"?15:7});auto code=r.setup->record_code();setup(r,"CONFIRM",{code,1});setup(r,"FINISH");
  v1::Config saved;uint32_t g;unsigned slot;C(store.load(saved,g,slot));C(saved.qualified());C(saved.evidence==(mode=="full"?15:7));C(r.setup->lamp_allowed()==(mode=="full"));C(!r.setup->active());C(!r.enabled());C(r.control->state()==v1::State::Unhomed);C(fake_i2c_reads==0);C(fake_adc_gpio_inits==0);C(fake_non_temperature_adc_reads==0);
  if(mode=="light"){
    auto original=store.memory;auto pulses=r.emitted();
    auto check=[&](unsigned level){
      C(r.setup->lamp(*r.control)==level);C(!r.enabled());C(!r.control->permitted());
      C(r.emitted()==pulses);C(store.memory==original);C(!r.setup->lamp_allowed());
    };
    r.advance(100);check(0);
    setup(r,"LIGHT",{125});auto id=seq;check(125);
    r.advance(600);setup(r,"LIGHT",{1000,id});check(1000);
    r.advance(500);check(1000);
    setup(r,"LIGHT",{0});check(0);
    setup(r,"LIGHT",{500});id=seq;check(500);
    r.advance(920);check(0);
    auto deny=[&](int n,unsigned token){
      bool denied=false;
      try{setup(r,"LIGHT",{n,token});}catch(const std::runtime_error&){denied=true;}
      C(denied);check(0);
    };
    deny(500,id);deny(1001,0);deny(-1,0);
    setup(r,"LIGHT",{250});id=seq;
    for(int n=0;n<59;n++){r.advance(500);setup(r,"LIGHT",{250,id});check(250);}
    r.advance(520);check(0);deny(250,id);
    setup(r,"LIGHT",{700});check(700);
    fake_uart_ok=false;r.advance(200);check(0);
  }
 }
 std::cout<<"PASS "<<checks<<" actual-code "<<mode<<" fake-boundary checks\n";return 0;
}catch(const std::exception&e){std::cerr<<e.what()<<"\n";return 1;}}
