#pragma once
#include "control.hpp"
#include <array>
#include <charconv>
#include <cstdio>
#include <string_view>
namespace v1 {
inline uint16_t crc16(std::string_view b){uint16_t c=0xffff;for(unsigned char x:b){c^=uint16_t(x)<<8;for(int j=0;j<8;j++)c=uint16_t(c&0x8000?(c<<1)^0x1021:c<<1);}return c;}
template<class T>bool num(std::string_view s,T&v,int base=10){if(s.empty())return false;auto a=std::from_chars(s.data(),s.data()+s.size(),v,base);return a.ec==std::errc{}&&a.ptr==s.data()+s.size();}
inline bool parse(std::string_view s,Command&c){
 if(s.size()>128)return false;auto k=s.rfind('|');uint16_t crc=0;
 if(k==s.npos||s.size()-k!=5||!num(s.substr(k+1),crc,16)||crc!=crc16(s.substr(0,k)))return false;
 std::array<std::string_view,8>f{};size_t at=0;for(auto&v:f){auto e=s.find('|',at);if(e==s.npos)return false;v=s.substr(at,e-at);at=e+1;}
 if(at!=k+1||f[0]!="RV2"||f[1]!="C"||f[2].size()!=8)return false;
 Command x{};unsigned enable=0;if(!num(f[2],x.boot,16)||!num(f[3],x.sequence)||!num(f[4],x.deadline)||!num(f[6],x.argument)||!num(f[7],enable)||enable>1||x.argument< -360000||x.argument>360000)return false;
 if(f[5]=="HEARTBEAT")x.action=Action::Heartbeat;else if(f[5]=="ENABLE")x.action=Action::Enable;else if(f[5]=="YAW")x.action=Action::Yaw;
 else if(f[5]=="CENTRE")x.action=Action::Centre;else if(f[5]=="RECOVER_CENTRE")x.action=Action::RecoverCentre;else if(f[5]=="STOP")x.action=Action::Stop;else if(f[5]=="DISABLE")x.action=Action::Disable;else if(f[5]=="LAMP")x.action=Action::Lamp;else return false;
 if(x.action!=Action::Yaw&&x.action!=Action::Lamp&&x.argument)return false;if(x.action==Action::Lamp&&x.argument!=0&&x.argument!=1000)return false;x.enabled=enable;c=x;return true;
}
struct SetupCommand {uint32_t boot=0,sequence=0;uint64_t deadline=0;std::string_view op;std::array<int64_t,6>p{};};
inline bool parse_setup(std::string_view s,SetupCommand&c){
 if(s.size()>128)return false;auto k=s.rfind('|');uint16_t crc=0;if(k==s.npos||s.size()-k!=5||!num(s.substr(k+1),crc,16)||crc!=crc16(s.substr(0,k)))return false;
 std::array<std::string_view,12>f{};size_t at=0;for(auto&v:f){auto e=s.find('|',at);if(e==s.npos)return false;v=s.substr(at,e-at);at=e+1;}
 if(at!=k+1||f[0]!="RV2"||f[1]!="K"||f[2].size()!=8)return false;SetupCommand x{};
 if(!num(f[2],x.boot,16)||!num(f[3],x.sequence)||!num(f[4],x.deadline)||f[5].empty()||f[5].size()>16)return false;x.op=f[5];
 for(unsigned j=0;j<6;j++)if(!num(f[j+6],x.p[j])||x.p[j]< -2147483647ll||x.p[j]>4294967295ll)return false;c=x;return true;
}
inline size_t finish_line(char*b,size_t cap,int n){if(n<0||size_t(n)+7>cap)return 0;int t=std::snprintf(b+n,cap-size_t(n),"|%04X\n",unsigned(crc16({b,size_t(n)})));return t==6?size_t(n+6):0;}
inline size_t telemetry(char*b,size_t cap,uint32_t boot,uint64_t now,const Control&c,const Inputs&i,uint32_t setup_sequence=0,bool test_output=false){
 int temperature=i.temperature_ok&&std::isfinite(i.temperature)?int(std::lround(std::fmax(-2000.f,std::fmin(2000.f,i.temperature))*100)):0;
 int n=std::snprintf(b,cap,"RV2|T|%08x|%llu|%u|%u|%d|%u|%u|%u|%d|%u|%u|%u|%u|%u|%u",unsigned(boot),(unsigned long long)now,unsigned(c.state()),unsigned(c.faults()),c.referenced()?int(std::lround(c.yaw(i.phase)*1000)):-1,unsigned(c.referenced()),unsigned(i.hall_active),unsigned(i.hall_ready),temperature,unsigned(i.temperature_ok),unsigned(i.onchip_temperature),unsigned(std::max(c.last_sequence(),setup_sequence)),unsigned(test_output||c.lamp()),unsigned(c.reference_warning()),unsigned(hall_health(i)&&i.driver_ok));return finish_line(b,cap,n);
}
inline size_t ack(uint32_t boot,uint32_t seq,bool ok,const Control&c,uint64_t now,char*b,size_t cap){return finish_line(b,cap,std::snprintf(b,cap,"RV2|A|%08x|%u|%u|%u|%u|%llu",unsigned(boot),unsigned(seq),unsigned(ok),unsigned(c.state()),unsigned(c.faults()),(unsigned long long)now));}
inline size_t clock_reply(std::string_view q,uint32_t boot,uint64_t now,char*b,size_t cap){
 if(q.size()!=27||q.substr(0,6)!="RV2|Q|"||q[22]!='|')return 0;uint64_t nonce=0;uint16_t crc=0;
 if(!num(q.substr(6,16),nonce,16)||!num(q.substr(23),crc,16)||crc!=crc16(q.substr(0,22)))return 0;
 return finish_line(b,cap,std::snprintf(b,cap,"RV2|R|%08x|%.*s|%llu",unsigned(boot),16,q.data()+6,(unsigned long long)now));
}
class RawLine {
 std::array<char,129>b_{};size_t n_=0,ready_=0;bool drop_=false;
public:
 bool push(char ch){if(ch=='\r')return false;if(ch=='\n'){bool good=!drop_&&n_;ready_=n_;n_=0;drop_=false;return good;}if(n_==128||ch<' '||ch>126)drop_=true;if(!drop_)b_[n_++]=ch;return false;}
 std::string_view value()const{return {b_.data(),ready_};}
};
class ReplyQueue {
 std::array<std::array<char,128>,8> data_{};std::array<size_t,8> sizes_{};unsigned head_=0,count_=0;
public:
 bool full()const{return count_==8;}bool empty()const{return !count_;}
 bool push(const char*s,size_t n){if(full()||n>128)return false;auto slot=(head_+count_)%8;for(size_t j=0;j<n;j++)data_[slot][j]=s[j];sizes_[slot]=n;++count_;return true;}
 size_t pop(char*out){if(empty())return 0;auto n=sizes_[head_];for(size_t j=0;j<n;j++)out[j]=data_[head_][j];head_=(head_+1)%8;--count_;return n;}
};
}
