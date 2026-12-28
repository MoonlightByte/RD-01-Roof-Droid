#include "v2_rig.hpp"
#include <iostream>
#include <stdexcept>
using namespace v1;
#define CHECK(x) do{if(!(x))throw std::runtime_error("line "+std::to_string(__LINE__)+" " #x);}while(0)
static uint32_t seq=0;
static bool send(V2Rig&r,const char*op,std::initializer_list<int64_t>args={}){
 char b[128];std::array<int64_t,6>a{};std::copy(args.begin(),args.end(),a.begin());
 int n=std::snprintf(b,sizeof b,"RV2|K|00001234|%u|%llu|%s|%lld|%lld|%lld|%lld|%lld|%lld",++seq,(unsigned long long)r.now()+300,op,(long long)a[0],(long long)a[1],(long long)a[2],(long long)a[3],(long long)a[4],(long long)a[5]);
 auto z=finish_line(b,sizeof b,n);auto reply=r.bytes({b,z});
 CHECK(!reply.empty());
 return reply.find("RV2|S|00001234|"+std::to_string(seq)+"|1|")==0;
}
static void run(V2Rig&r){
 for(int j=0;j<145&&r.control->state()==State::Panning;j++){
  CHECK(send(r,"KEEP"));r.advance(100);CHECK(std::abs(r.rate())<=8.01f);
 }
 CHECK(!r.enabled());CHECK(!r.control->faults());CHECK(!r.control->referenced());
 CHECK(r.control->state()==State::Uncommissioned);
}
static void centre_test(){
 BenchHome e;e.seed(0,120);
 Inputs i{};i.hall_ready=true;i.event_count=1;
 auto edge=[&](int raw,int total,bool on,bool forward){
  i.phase=phase(raw);i.emitted_total=total;
  i.events[0]={i.phase,0,on,i.emitted_total,forward};e.observe(i);
 };
 edge(20,0,false,true);CHECK(!e.passes()); // started inside
 edge(-20,10,true,true);edge(20,50,false,true);
 CHECK(e.passes()==1&&e.centre()==0&&e.position(20)==20);
 edge(18,70,true,false);edge(-22,110,false,false);
 CHECK(e.passes()==2&&e.centre()==9678&&e.position(phase(-22))==9660);
 edge(-22,120,true,true);edge(-22,140,false,false);
 edge(-10,150,true,true);edge(10,174,false,true); // hidden reversal
 edge(20,184,true,true);edge(21,185,false,true);
 edge(30,194,true,true);edge(2230,2394,false,true);
 edge(2240,2404,true,true);i.hall_overflow=true;edge(2260,2424,false,true);
 CHECK(e.passes()==2&&e.centre()==9678);
 i.hall_overflow=false;
 edge(2280,2444,true,true);e.release();e.seed(2290,0);
 edge(2300,2464,false,true);
 CHECK(e.passes()==3&&e.centre()==2290&&e.position(2300)==10);
}
static void sweep_test(){
 for(int sign:{-1,1}){
  MemoryStore store;V2Rig r(store);
  CHECK(!send(r,"SWEEP",{19360,8,8,8}));
  CHECK(send(r,"BEGIN",{1,1}));CHECK(send(r,"DIRECTION",{1}));r.advance(90);
  CHECK(send(r,"TRACK",{754,0,0}));
  CHECK(!send(r,"SWEEP",{0,8,8,8}));
  CHECK(!send(r,"SWEEP",{19361*sign,8,8,8}));
  CHECK(!send(r,"SWEEP",{9680*sign,19,8,8}));
  CHECK(!send(r,"SWEEP",{19360}));
  CHECK(send(r,"SWEEP",{19360*sign,8,8,8}));
  CHECK(!send(r,"SWEEP",{-9680*sign,8,8,8}));
  for(int n=0;n<960&&r.control->state()==State::Panning;n++){
   CHECK(send(r,"KEEP"));r.advance(100);
   if(n>18&&r.emitted()<18900)CHECK(r.enabled()&&r.rate()*sign>7.9f);
  }
  CHECK(!r.enabled()&&!r.control->faults()&&r.emitted()==19360);
  CHECK(r.control->estimate().passes()==2);
  CHECK(send(r,"SWEEP",{19360*sign,6,8,8}));
  r.advance(250);CHECK(r.enabled());r.advance(400);CHECK(!r.enabled());
  CHECK(!r.control->estimate().seeded()&&!store.writes&&!store.erases);
 }
}
int main(){
 sweep_test();
 centre_test();
 MemoryStore store;V2Rig r(store);r.hall_stuck(1);
 CHECK(!send(r,"TRACK",{0,0,0}));CHECK(!send(r,"AIM",{100}));
 CHECK(send(r,"BEGIN",{1,1}));CHECK(send(r,"DIRECTION",{1}));r.advance(90);
 CHECK(!send(r,"TRACK",{0,1,0}));CHECK(!send(r,"TRACK",{0,0,1}));
 CHECK(send(r,"TRACK",{0,0,0}));CHECK(!r.enabled()&&!r.emitted());
 CHECK(send(r,"READ",{10}));CHECK(!send(r,"SCAN",{1}));
 CHECK(!send(r,"FINISH"));CHECK(!send(r,"AIM",{2421}));
 CHECK(!send(r,"AIM",{2420,19,12,12}));
 CHECK(!send(r,"AIM",{2420,18,16,12}));
 CHECK(!send(r,"AIM",{2420,18,12,16}));
 CHECK(send(r,"AIM",{2420}));run(r);CHECK(std::abs(int(r.emitted())-2420)<=1);
 CHECK(!r.control->estimate().passes());
 CHECK(send(r,"AIM",{4840}));run(r);
 CHECK(send(r,"AIM",{6000}));run(r);
 CHECK(!r.control->estimate().passes());
 r.hall_stuck(0);
 // Physical rig starts at 180 degrees, so the reverse pass is at raw 4840.
 CHECK(send(r,"AIM",{4000}));run(r);
 CHECK(r.control->estimate().passes()==1);
 CHECK(std::abs(phase_error(4840,r.control->estimate().centre()))<=1);
 CHECK(send(r,"AIM",{900}));run(r);CHECK(r.control->estimate().passes()==2);
 CHECK(send(r,"AIM",{1200}));r.advance(150);CHECK(r.enabled());
 r.advance(400);CHECK(!r.enabled());CHECK(!r.control->estimate().seeded());
 CHECK(!send(r,"AIM",{1000}));CHECK(send(r,"ABORT"));
 CHECK(!r.enabled()&&!r.control->referenced()&&!store.erases&&!store.writes);
 std::cout<<"Commissioning home tests passed\n";
}
