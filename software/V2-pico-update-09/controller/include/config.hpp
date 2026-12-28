#pragma once
#include "model.hpp"
#include <array>
namespace v1 {
struct DriverConfig {
 uint16_t rsense_milliohm=110,run_ma=500,hold_ma=300,microsteps=8;
 uint8_t address=0;bool stealth=true;
 int scale_at(unsigned ma,double volts)const{return int(32.*1.4142135623730951*(ma/1000.)*((rsense_milliohm+20)/1000.)/volts+.5)-1;}
 bool vsense()const{return scale_at(run_ma,.180)<=31;}
 int scale(unsigned ma)const{return scale_at(ma,vsense()?.180:.325);}
 bool valid()const{return address==0&&rsense_milliohm==110&&run_ma>=300&&run_ma<=500&&hold_ma>0&&hold_ma<=300&&hold_ma<=run_ma&&microsteps==8&&stealth&&scale(run_ma)>=0&&scale(run_ma)<=31&&scale(hold_ma)>=0&&scale(hold_ma)<=31;}
 uint32_t gconf()const{return (1u<<6)|(1u<<7);}
 uint32_t chopconf()const{return 0x10000053u|(5u<<24)|(vsense()?(1u<<17):0);}
 uint32_t currents()const{return uint32_t(scale(hold_ma))|(uint32_t(scale(run_ma))<<8)|(1u<<16);}
 uint32_t pwmconf()const{return 0xC10D0024u;}
};
// Schema 5 distinguishes verified motion with no lights from a fully tested assembly.
// A partial mask from an earlier schema can never authorize this controller.
constexpr uint8_t motion_evidence=7, all_evidence=15;
struct Config {
 Calibration cal{};DriverConfig driver{};uint8_t evidence=0;
 bool parameters()const{return cal.windows_valid()&&driver.valid()&&driver.run_ma==500&&driver.hold_ma==300;}
 bool qualified()const{return cal.valid()&&parameters()&&(evidence==motion_evidence||evidence==all_evidence);}
};
constexpr size_t record_size=256;using Record=std::array<uint8_t,record_size>;
inline uint32_t crc32(const uint8_t*p,size_t n){uint32_t c=~0u;for(size_t i=0;i<n;i++){c^=p[i];for(int j=0;j<8;j++)c=(c>>1)^((c&1)?0xedb88320u:0);}return ~c;}
inline void put32(Record&r,size_t at,uint32_t v){for(unsigned j=0;j<4;j++)r[at+j]=uint8_t(v>>(8*j));}
inline uint32_t get32(const Record&r,size_t at){uint32_t v=0;for(unsigned j=0;j<4;j++)v|=uint32_t(r[at+j])<<(8*j);return v;}
inline Record encode_config(const Config&c,uint32_t generation){
 Record r{};r.fill(255);put32(r,0,0x32435652);put32(r,4,5);put32(r,8,generation);
 put32(r,12,c.cal.commissioned);put32(r,16,c.cal.windows_set);put32(r,20,c.cal.positive_dir_high);put32(r,24,c.cal.approach_positive);
 put32(r,28,c.cal.home_speed_mdeg_s);put32(r,32,c.cal.tolerance_steps);
 put32(r,36,c.cal.on[0]);put32(r,40,c.cal.off[0]);put32(r,44,c.cal.on[1]);put32(r,48,c.cal.off[1]);
 put32(r,52,c.driver.address);put32(r,56,c.driver.rsense_milliohm);put32(r,60,c.driver.run_ma);put32(r,64,c.driver.hold_ma);put32(r,68,c.driver.microsteps);put32(r,72,c.driver.stealth);put32(r,76,c.evidence);put32(r,92,crc32(r.data(),92));return r;
}
inline bool decode_config(const Record&r,Config&c,uint32_t&generation){
 if(get32(r,0)!=0x32435652||get32(r,4)!=5||get32(r,92)!=crc32(r.data(),92))return false;
 for(size_t k=80;k<92;k++)if(r[k]!=255)return false;for(size_t k=96;k<r.size();k++)if(r[k]!=255)return false;
 for(size_t k: {12,16,20,24,72})if(get32(r,k)>1)return false;
 if(get32(r,28)>15000||get32(r,32)>turn_steps/360||get32(r,52)!=0||get32(r,56)!=110||get32(r,60)<300||get32(r,60)>500||!get32(r,64)||get32(r,64)>300||get32(r,68)!=8||get32(r,76)>15)return false;
 for(size_t k: {36,40,44,48})if(get32(r,k)>65535)return false;
 Config x{};x.cal.commissioned=get32(r,12);x.cal.windows_set=get32(r,16);x.cal.positive_dir_high=get32(r,20);x.cal.approach_positive=get32(r,24);x.cal.home_speed_mdeg_s=get32(r,28);x.cal.tolerance_steps=get32(r,32);
 x.cal.on={uint16_t(get32(r,36)),uint16_t(get32(r,44))};x.cal.off={uint16_t(get32(r,40)),uint16_t(get32(r,48))};x.driver.run_ma=get32(r,60);x.driver.hold_ma=get32(r,64);x.driver.stealth=get32(r,72);x.evidence=get32(r,76);
 if(!x.driver.valid()||(x.cal.windows_set&&!x.cal.windows_valid())||(x.cal.commissioned&&!x.qualified()))return false;c=x;generation=get32(r,8);return true;
}
// Two 4 KiB slots; body page first, committed marker in a separate page last.
// Erased/torn/uncommitted slots are never selected. Generation wraps modulo 2^32.
class Store {
public:
 virtual ~Store()=default;virtual bool read(unsigned slot,unsigned offset,uint8_t*p,size_t n)=0;virtual bool erase(unsigned slot)=0;virtual bool program(unsigned slot,unsigned offset,const uint8_t*p,size_t n)=0;
 bool slot(unsigned k,Config&c,uint32_t&g){Record body{},mark{};if(!read(k,0,body.data(),256)||!read(k,256,mark.data(),256))return false;if(get32(mark,0)!=0x434f4d54||get32(mark,4)!=get32(body,8)||get32(mark,8)!=get32(body,92))return false;for(size_t j=12;j<256;j++)if(mark[j]!=0xff)return false;return decode_config(body,c,g);}
 bool load(Config&c,uint32_t&g,unsigned&index){Config a{},b{};uint32_t ag=0,bg=0;bool av=slot(0,a,ag),bv=slot(1,b,bg);if(!av&&!bv)return false;bool takeb=bv&&(!av||(bg!=ag&&uint32_t(bg-ag)<0x80000000u));c=takeb?b:a;g=takeb?bg:ag;index=takeb?1:0;return true;}
 bool save(const Config&c){if(!c.driver.valid()||(c.cal.windows_set&&!c.cal.windows_valid())||c.evidence>15||(c.cal.commissioned&&!c.qualified()))return false;Config old{};uint32_t g=0;unsigned index=1;bool found=load(old,g,index);unsigned dest=found?1-index:0;auto body=encode_config(c,found?g+1:0);Config valid{};uint32_t vg=0;if(!decode_config(body,valid,vg)||!erase(dest)||!program(dest,0,body.data(),256))return false;Record marker{};marker.fill(0xff);put32(marker,0,0x434f4d54);put32(marker,4,vg);put32(marker,8,get32(body,92));if(!program(dest,256,marker.data(),256))return false;Config check{};uint32_t cg;return slot(dest,check,cg)&&cg==vg;}
};
}
