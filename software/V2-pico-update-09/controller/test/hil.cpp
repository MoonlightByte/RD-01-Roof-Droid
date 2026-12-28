#include "v2_rig.hpp"
#include <iostream>
#include <sstream>
int main(){MemoryStore store;V2Rig rig(store);std::string line;while(std::getline(std::cin,line)){
 if(line.rfind("@STEP ",0)==0)rig.advance(std::stoul(line.substr(6)));
 else if(line.rfind("@HALL ",0)==0)rig.hall_stuck(std::stoi(line.substr(6)));
 else if(line.rfind("@SLIP ",0)==0)rig.slip(std::stoi(line.substr(6)));
 else if(line=="@UART_FAIL")fake_uart_ok=false;
 else if(line=="@OT")fake_registers[0x6f]|=2;
 else if(!line.empty()&&line[0]!='@')std::cout<<rig.bytes(line+"\n");
 std::cout<<"#TIME "<<rig.now()<<"\n"<<rig.telemetry()<<"#DONE\n"<<std::flush;
}}
