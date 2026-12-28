#pragma once
#include "config.hpp"
#include <cstring>
struct MemoryStore:v1::Store {
 std::array<std::array<uint8_t,4096>,2> memory;int fail_after=-1;unsigned erases=0,writes=0;
 MemoryStore(){for(auto&s:memory)s.fill(255);}
 bool permit(){if(fail_after==0)return false;if(fail_after>0)--fail_after;return true;}
 bool read(unsigned s,unsigned at,uint8_t*p,size_t n)override{if(s>1||at+n>4096)return false;std::memcpy(p,memory[s].data()+at,n);return true;}
 bool erase(unsigned s)override{if(!permit())return false;memory[s].fill(255);++erases;return true;}
 bool program(unsigned s,unsigned at,const uint8_t*p,size_t n)override{if(!permit())return false;for(size_t j=0;j<n;j++){if((memory[s][at+j]&p[j])!=p[j])return false;memory[s][at+j]&=p[j];}++writes;return true;}
};
