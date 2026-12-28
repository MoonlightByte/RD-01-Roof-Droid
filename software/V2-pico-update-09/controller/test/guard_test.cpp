#include "drive_profile.hpp"
#include "config.hpp"
#include <stdexcept>
#include <iostream>
using namespace v1;
#define CHECK(x) do{if(!(x))throw std::runtime_error("line "+std::to_string(__LINE__)+" " #x);}while(0)
int main(){
 DriverConfig cfg{};
 CHECK(cfg.valid()&&cfg.vsense()&&cfg.currents()==0x10f09&&cfg.chopconf()==0x15020053);
 CHECK(cfg.run_ma==500&&cfg.hold_ma==300);
 for(int speed=2;speed<=18;speed++){
  for(int rise:{8,10,12})for(int brake:{8,10,12}){
   DriveProfile p{speed,rise,brake,0,0};CHECK(p.valid());CHECK(p.fits(100));
   for(int steps:{1,2,15,60,161,403,1210,2420}){
    auto m=p.plan(steps);
    CHECK(m.rate(0)==0&&m.peak<=speed&&m.finish>=m.up+m.down-.0001f);
    if(!p.fits(steps))continue;
    if(steps==2420&&speed>=10){
     CHECK(m.lead==.8f&&m.rate(400)<.501f&&m.rate(800)<=1.001f);
     CHECK(m.finish>m.lead+m.up+m.down);
    }
    float prior=0,travel=0;
    for(unsigned ms=1;ms<=unsigned((m.finish+.5f)*1000);++ms){
     float v=m.rate(ms);
     CHECK(v>=0&&v<=speed&&v-prior<=rise*.001f+.0001f&&prior-v<=brake*.001f+.0001f);
     travel+=v*.001f*steps_degree;
     if(travel>=steps){CHECK(v<1.0f);break;}
     prior=v;
    }
    CHECK(travel>=steps);
   }
   if(speed>=10)CHECK(p.fits(turn_steps/4));
   CHECK(!p.fits(turn_steps/4+1));
  }
 }
 DriveProfile p{2,8,8,120,2};CHECK(!p.fits(2420));
 p.speed=19;CHECK(!p.valid());p.speed=8;p.confirm=0;CHECK(!p.valid());
 Inputs i{};i.driver_cs=15;i.sg_valid=true;
 DriveGuard g{};
 auto reset=[&](){g={};g.profile={8,12,12,120,2};i.sg_valid=true;i.sg_io_error=false;i.driver_cs=15;i.driver_hot=false;};
 auto poll=[&](unsigned ms,int result,int travel=50){
  i.now=i.sg_time=ms;i.sg_value=result;return g.check(i,travel,ms);
 };
 reset();CHECK(poll(100,0,5)&&poll(150,0));CHECK(!g.streak);
 CHECK(poll(200,80)&&g.streak==1);
 i.now=220;CHECK(g.check(i,60,220)&&g.streak==1);
 CHECK(poll(250,121)&&!g.streak);
 CHECK(poll(300,120)&&!poll(350,120)&&g.reason==1);
 reset();g.profile.confirm=1;
 CHECK(poll(200,999)&&!poll(250,0)&&g.reason==1);
 reset();CHECK(poll(200,999));i.sg_valid=false;
 CHECK(poll(350,999)&&!poll(360,999)&&g.reason==2);
 reset();i.sg_io_error=true;CHECK(!poll(200,150)&&g.reason==2);
 reset();i.driver_cs=16;CHECK(!poll(20,80)&&g.reason==3);
 reset();i.driver_hot=true;CHECK(!poll(20,80)&&g.reason==4);
 reset();g.profile=DriveProfile{};CHECK(poll(200,0)&&poll(450,0));
 std::cout<<"PASS acceleration limits, braking limits, current scales, guard freshness and trips\n";
}
