// Controller-side serial test peer. Runs production wire, bank selection,
// image validation, transfer, commit and trial gates against NOR-like RAM.
#include "engine.hpp"
#include "gate.hpp"
#include <cassert>
#include <fstream>
#include <iostream>
#include <memory>
#include <string>
#include <vector>
using namespace rd;
namespace {
struct Memory {
 std::vector<uint8_t> data;
 std::array<uint8_t,32> pub{};
 bool cuts=false;
 unsigned count=0;
 int writable=-1;
 explicit Memory(const char* path):data(2097152){
    std::ifstream f(path,std::ios::binary);
    f.read((char*)pub.data(),pub.size());f.read((char*)data.data(),data.size());assert(f);
 }
 const uint8_t* read(uint32_t at) const{assert(at<data.size());return data.data()+at;}
 bool change(unsigned off,unsigned len,const uint8_t* content){
    assert(writable>=0&&writable<=1);
    assert(off%len==0&&off+len<=journal);
    assert((off>=start[writable] && off+len<=start[writable]+size+sector)||
           (off>=records[writable]&&off+len<=records[writable]+sector));
    unsigned old=1-writable;
    bool seal=content&&off==records[writable]+page;
    for(unsigned i=0;i<len;++i){
      if(content)assert(data[off+i]==255);
      data[off+i]=content?content[i]:255;
      if(cuts&&(i==0||i+1==len/2||i+2==len||i+1==len)){
        Engine<Memory> reboot(*this,pub.data(),3);
        assert(reboot.current.bank==int(seal&&i+1==len?unsigned(writable):old));
        ++count;
      }
    }
    return true;
 }
 bool erase(uint32_t at){return change(at,sector,nullptr);}
 bool write(uint32_t at,const Bytes& b){return change(at,page,b.data());}
};
using Loader=Engine<Memory>;
void respond(Frame f){char line[64];reply(line,f);std::cout<<line<<std::flush;}
void gates(){
 HealthGate g;Frame confirm{'C',7,0,2};
 assert(!g.accepts(confirm,7,0,2));
 for(unsigned i=1;i<=22;i++)g.observe(100000*i,true);
 assert(g.ready&&!g.accepts(confirm,7,0,2));g.query(7,0,2);
 assert(!g.accepts(confirm,8,0,2)&&!g.accepts(confirm,7,1,2)&&!g.accepts(confirm,7,0,3));
 assert(g.accepts(confirm,7,0,2));g.observe(2300000,false);assert(!g.accepts(confirm,7,0,2));
 g.observe(2400000,true);g.observe(5000000,true);assert(!g.ready);
 assert(!enter_allowed({'E',7,0,2},7,0,2,false));
 assert(!enter_allowed({'E',7,0,2},6,0,2,true));
 assert(!enter_allowed({'E',7,1,2},7,0,2,true));
}
}
int main(int argc,char** argv){
 assert(argc==3);gates();
 const std::string mode=argv[2];
 Memory mem(argv[1]);
 auto original=mem.data;
 mem.cuts=mode=="cuts";
 uint32_t nonce=12345;
 auto boot=[&](){return std::make_unique<Loader>(mem,mem.pub.data(),++nonce);};
 auto engine=boot();
 if(engine->current.bank<0){respond({'X',0,11});return 0;}
 enum {Run,Service,Trial} state=Run;
 bool dropped=false;
 Input rx;Frame f{};
 HealthGate gate;
 char ch;
 while(std::cin.get(ch)){
   if(!rx.push(ch,f))continue;
   auto active=engine->current;
   unsigned slot=active.bank;
   if(state==Run){
     if(f.op=='Q')respond({'R',nonce,slot,active.build,mode!="busy"});
     if(f.op=='H'||enter_allowed(f,nonce,slot,active.build,mode!="busy")){
       state=Service;engine=boot();mem.writable=engine->target();
       if(f.op=='H')respond(engine->process({'Q'}));
     }
   }else if(state==Service){
     auto result=engine->process(f);
     if(mode=="drop" && !dropped && result.op=='A' && result.x==37){dropped=true;continue;}
     if(engine->trial){
       auto old=Loader(mem,mem.pub.data(),0).current;
       assert(old.bank==active.bank&&old.build==active.build);
       if(mode=="reset"){engine=boot();state=Run;}
       else{
         state=Trial;
         for(unsigned i=1;i<=25;i++)gate.observe(i*100000,true);
       }
     }
     respond(result);
   }else{
     unsigned dst=engine->target(),release=engine->candidate();
     if(f.op=='Q')respond(gate.query(nonce,dst,release));
     if(gate.accepts(f,nonce,dst,release)){
       if(mode=="corrupt")mem.data[start[dst]+800]^=1;
       bool ok=engine->confirm(dst,release);
       assert(ok==(mode!="corrupt"));
       engine=boot();state=Run;gate={};
       if(ok){
         assert(engine->current.build==release&&engine->current.bank==int(dst));
         mem.data[start[dst]+600]^=1;
         assert(Loader(mem,mem.pub.data(),0).current.bank==int(slot));
         mem.data[start[dst]+600]^=1;
       }
     }
   }
   if(mem.count)std::cerr.flush();
   if(f.op=='Q'&&state==Run){
     assert(!memcmp(original.data(),mem.data.data(),start[0]));
     assert(!memcmp(original.data()+journal,mem.data.data()+journal,8192));
     std::cerr<<"Boot "<<engine->current.build<<" slot "<<engine->current.bank<<" cut checks "<<mem.count<<std::endl;
   }
 }
}
