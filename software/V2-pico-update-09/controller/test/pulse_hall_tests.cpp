#include "pulse.hpp"
#include "hall.hpp"
#include <cstdio>
#include <vector>
#include <cmath>
using namespace v1;
static unsigned checks=0;
#define C(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d %s\n",__LINE__,#x);return 1;}}while(0)
int main(){
 for(uint32_t start: {0u,0xfffff000u}){
  Pulse p;bool prev=false;std::vector<uint32_t> rises;
  for(uint32_t dt=0;dt<10000000;dt+=50){auto r=p.tick(start+dt,true,false,484000);if(r.step&&!prev)rises.push_back(start+dt);prev=r.step;}
  C(rises.size()==4839);
  unsigned short_gaps=0,long_gaps=0;
  for(size_t j=1;j<rises.size();++j){auto d=uint32_t(rises[j]-rises[j-1]);C(d==2050||d==2100);short_gaps+=d==2050;long_gaps+=d==2100;}
  C(short_gaps>0&&long_gaps>0);
  double average=double(uint32_t(rises.back()-rises.front()))/(rises.size()-1);
  C(std::abs(average-1e6/484)<.02);
 }
 {Pulse p;bool prev=false;std::vector<uint32_t>rises;
  for(uint32_t t=0;t<20000;t+=50){auto o=p.tick(t,t<5000||t>=7000,t>=9000,2000000);if(o.step&&!prev)rises.push_back(t);prev=o.step;}
  for(size_t j=1;j<rises.size();++j)C(rises[j]-rises[j-1]>=1042);
 }
 {Pulse p;p.tick(0,true,false,484000);auto a=p.tick(100000,true,false,484000);C(a.step);C(!p.tick(100050,true,false,484000).step);C(!p.tick(100100,true,false,484000).step);C(!p.tick(100150,false,false,484000).step);C(!p.tick(100200,true,true,484000).step);}
 {HallInput h;HallEvent e;
  h.sample(0,false,0);C(!h.snapshot().ready);h.sample(1000,false,1);C(!h.snapshot().ready);h.sample(2000,false,2);C(h.snapshot().ready&&!h.snapshot().active);C(!h.pop(e));
  h.sample(3000,true,10);h.sample(4000,true,11);C(!h.pop(e));h.sample(5000,true,12);C(h.pop(e));C(e.active&&e.phase==10&&e.at_us==3000);C(!h.pop(e));
  h.sample(6000,false,20);h.sample(7000,true,21);h.sample(8000,true,22);h.sample(9000,true,23);C(!h.pop(e));C(h.snapshot().active);
  h.sample(15000,true,24);C(!h.snapshot().ready);h.sample(16000,true,25);h.sample(17000,true,26);C(h.snapshot().ready);
 }
 {HallInput h;for(unsigned i=0;i<3;i++)h.sample(i*1000,false,0);
  for(unsigned k=0;k<9;k++)for(unsigned j=0;j<3;j++)h.sample((3+k*3+j)*1000,k%2==0,uint16_t(k));
  C(h.snapshot().overflow);HallEvent e;unsigned count=0;while(h.pop(e))++count;C(count==8);C(h.snapshot().overflow);
 }
 std::printf("PASS %u actual accumulating-Pulse/HallInput checks; synthetic IRQ/time only\n",checks);
}
