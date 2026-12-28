#pragma once
#include "commission.hpp"
#include <cstring>
namespace v1 {
class ReceiptCache {
 struct Entry {std::array<char,129>request{};std::array<char,128>reply{};size_t request_size=0,reply_size=0;uint32_t boot=0,sequence=0;char domain=0;};
 std::array<Entry,8> entries_{};unsigned next_=0;
public:
 // 0=miss, 1=identical original receipt, -1=identity reused for other content.
 int lookup(char domain,uint32_t boot,uint32_t sequence,std::string_view request,char*out,size_t cap,size_t&n)const{
  for(const auto&e:entries_)if(e.domain==domain&&e.boot==boot&&e.sequence==sequence){
   if(e.request_size!=request.size()||std::memcmp(e.request.data(),request.data(),request.size()))return -1;
   if(e.reply_size>cap)return -1;std::memcpy(out,e.reply.data(),e.reply_size);n=e.reply_size;return 1;
  }return 0;
 }
 void store(char domain,uint32_t boot,uint32_t sequence,std::string_view request,const char*reply,size_t n){
  if(request.size()>128||n>128||!n)return;auto&e=entries_[next_++%entries_.size()];e.domain=domain;e.boot=boot;e.sequence=sequence;e.request_size=request.size();e.reply_size=n;std::memcpy(e.request.data(),request.data(),request.size());std::memcpy(e.reply.data(),reply,n);
 }
};
struct DispatchResult {size_t size=0;bool reacquire=false;};
template<class Off> DispatchResult dispatch(std::string_view line,uint32_t boot,Commission&setup,Control&control,const Inputs&i,ReceiptCache&cache,char*out,size_t cap,Off off){
 auto n=clock_reply(line,boot,i.now,out,cap);if(n)return {n,false};
 Command c{};SetupCommand q{};bool motion=parse(line,c),configuration=!motion&&parse_setup(line,q);
 if(!motion&&!configuration)return {};
 char domain=motion?'C':'K';uint32_t b=motion?c.boot:q.boot,s=motion?c.sequence:q.sequence;
 if(b!=boot)return {};int found=cache.lookup(domain,b,s,line,out,cap,n);if(found==1)return {n,false};
 if(found<0){if(motion)return {ack(boot,s,false,control,i.now,out,cap),false};return {};}
 bool changed=false;
 if(motion){
  // Motion and the stationary light test are mutually exclusive.
  if(c.action!=Action::Heartbeat)setup.cancel_light();
  if(c.action==Action::Stop||c.action==Action::Disable)off();
  bool ok=(c.action!=Action::Lamp||c.argument==0||setup.lamp_allowed())&&control.command(c,i);n=ack(boot,s,ok,control,i.now,out,cap);
 }else{
  changed=q.op=="BEGIN"||q.op=="DRIVER"||q.op=="DIRECTION"||q.op=="WINDOWS"||q.op=="FINISH"||q.op=="ABORT";
  if(changed)off();if(q.op=="MOVE"&&q.p[0]==5)off();n=setup.handle(q,control,i,out,cap);
 }
 cache.store(domain,b,s,line,out,n);return {n,changed};
}
}
