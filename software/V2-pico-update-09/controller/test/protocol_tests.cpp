#include "dispatch.hpp"
#include "rx_ring.hpp"
#include "memory_store.hpp"
#include <string>
#include <cstdio>
using namespace v1;
static unsigned checks=0;
#define C(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d %s\n",__LINE__,#x);return 1;}}while(0)
std::string frame(std::string body){char b[8];std::snprintf(b,sizeof b,"|%04X",crc16(body));return body+b;}
struct Hardware:SetupHardware {
 unsigned programs=0,reads=0,status_reads=0;
 bool set_driver(const DriverConfig&)override{++programs;return true;}
 DriverReadback read_driver(const DriverConfig&d)override{++reads;return {d.gconf(),d.chopconf(),d.pwmconf(),4,true};}
 DriverStatus status()override{++status_reads;DriverStatus d;d.ok=true;return d;}
};
Calibration calibration(){Calibration c;c.commissioned=c.windows_set=true;c.on={200,9480};c.off={9480,200};c.tolerance_steps=20;c.home_speed_mdeg_s=10000;return c;}
Inputs healthy(uint64_t now){Inputs i;i.now=i.sampled_at=now;i.hall_ready=i.driver_ok=i.temperature_ok=true;i.temperature=25;return i;}
int main(){
 C(crc16("123456789")==0x29b1);
 {Command c;C(parse(frame("RV2|C|00001234|1|300|ENABLE|0|1"),c));C(c.action==Action::Enable&&c.enabled);
  C(!parse(frame("RV1|C|00001234|1|300|DEPLOY|0|1"),c));C(!parse(frame("RV2|C|00001234|1|300|DEPLOY|0|1"),c));C(!parse(frame("RV2|C|00001234|1|300|STOW|0|1"),c));
  C(parse(frame("RV2|C|00001234|1|300|YAW|-179000|1"),c));C(!parse(frame("RV2|C|00001234|1|300|YAW|360001|1"),c));
  RawLine line;auto f=frame("RV2|C|00001234|1|300|ENABLE|0|1");bool got=false;
  for(size_t k=0;k<f.size();k++){got|=line.push(f[k]);if(k==8)got|=line.push('\r');}C(!got);C(line.push('\n'));C(line.value()==f);
  for(unsigned k=0;k<140;k++)C(!line.push('X'));C(!line.push('\n'));
  for(char ch:f)line.push(ch);C(line.push('\n'));C(line.value()==f);
  for(char ch: {'\0','\x01',char(0x80)}){line.push(ch);for(char b:f)line.push(b);C(!line.push('\n'));}
 }
 {Config c;C(!c.qualified());C(c.driver.valid());C(c.driver.currents()==0x00010f09);C(c.driver.microsteps==8);C(((c.driver.chopconf()>>24)&15)==5);C(c.driver.chopconf()&(1u<<28));C(c.driver.gconf()&(1u<<7));
  for(unsigned ma: {501u,700u,1000u}){auto d=c.driver;d.run_ma=ma;C(!d.valid());}
  auto record=encode_config(c,5);Config decoded;uint32_t gen;C(decode_config(record,decoded,gen));C(!decoded.qualified()&&!decoded.cal.windows_set&&decoded.cal.on[0]==65535);
  put32(record,0,0x33435652);put32(record,92,crc32(record.data(),92));C(!decode_config(record,decoded,gen));
  c.cal=calibration();
  for(unsigned mask=0;mask<16;++mask){c.evidence=mask;C(c.qualified()==(mask==7||mask==15));}
  c.evidence=7;auto prior=encode_config(c,42);C(decode_config(prior,decoded,gen));
  put32(prior,4,4);put32(prior,92,crc32(prior.data(),92));C(!decode_config(prior,decoded,gen));
  c.evidence=15;C(c.qualified());MemoryStore s;C(s.save(c));Config restored;unsigned slot;C(s.load(restored,gen,slot));C(restored.qualified());
  auto changed=c;changed.cal.home_speed_mdeg_s=5000;s.fail_after=2;C(!s.save(changed));C(s.load(restored,gen,slot));C(restored.cal.home_speed_mdeg_s==10000);
 }
 {Config cfg;MemoryStore store;Hardware hw;Control c(0x1234,calibration());Commission m(0x1234,cfg,store,hw,false);ReceiptCache cache;char out[128];unsigned offs=0;
  auto i=healthy(0);auto enable=frame("RV2|C|00001234|1|300|ENABLE|0|1");auto a=dispatch(enable,0x1234,m,c,i,cache,out,sizeof out,[&]{++offs;});C(a.size);std::string original(out,a.size);C(c.permitted());
  auto conflict=frame("RV2|C|00001234|1|300|YAW|90000|1");auto r=dispatch(conflict,0x1234,m,c,i,cache,out,sizeof out,[&]{++offs;});C(r.size&&std::string(out,r.size)!=original);C(c.last_sequence()==1);
  i=healthy(400);r=dispatch(enable,0x1234,m,c,i,cache,out,sizeof out,[&]{++offs;});C(r.size==original.size()&&std::string(out,r.size)==original);C(offs==0);
  i=healthy(501);c.tick(i);C(!c.permitted());C(!c.referenced()); // cached ENABLE did not renew link or re-arm
  auto read=frame("RV2|K|00001234|1|801|READ|3|0|0|0|0|0");i=healthy(501);r=dispatch(read,0x1234,m,c,i,cache,out,sizeof out,[&]{++offs;});C(r.size);unsigned status=hw.status_reads;
  auto writes=store.writes;r=dispatch(read,0x1234,m,c,i,cache,out,sizeof out,[&]{++offs;});C(r.size&&hw.status_reads==status&&hw.programs==0&&hw.reads==0&&store.writes==writes);
 }
 {RxRing ring;char ch;for(unsigned n=0;n<1100;n++)ring.push('X');C(ring.overflows()==1);ring.push('\n');ring.push('A');ring.push('\n');C(ring.pop(ch)&&ch=='A');C(ring.pop(ch)&&ch=='\n');C(!ring.pop(ch));}
 std::printf("PASS %u actual protocol/config/journal/cache/RX checks; no hardware\n",checks);
}
