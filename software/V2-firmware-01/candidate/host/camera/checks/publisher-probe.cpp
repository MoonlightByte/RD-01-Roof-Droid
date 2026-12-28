#include <iostream>
#include <limits>
#include "rd01_observation_publisher.hpp"
void require(bool ok,const char *why){if(!ok)throw std::runtime_error(why);}
int main(){
    rd01::ObservationPublisher p;
    const libcamera::Size size{1280,720};
    const std::vector<Detection> car{{1,"car",.9f,320,250,200,180}};
    for(unsigned i=0;i<4;i++)require(p.publish(i,size,true,car,1000+200*i),"normal frame");
    require(p.publish(4,size,true,{},1800),"empty valid frame");
    require(p.publish(5,size,false,car,2000),"invalid inference frame");
    const std::vector<Detection> bad{
        {1,"car",std::numeric_limits<float>::quiet_NaN(),0,0,20,20},
        {1,"car",1.5f,0,0,20,20},{1,"car",-.1f,0,0,20,20},
        {1,"car",.9f,2000,0,5,5},{1,"car",.9f,-5,-5,20,20}};
    require(p.publish(6,size,true,bad,2200),"filtered/clamped frame");
    require(!p.publish(6,size,true,car,2400),"duplicate sequence accepted");
    require(!p.publish(4,size,true,car,2400),"old sequence accepted");
    require(!p.publish(7,size,true,car,2300),"unthrottled frame");
    require(!p.publish(7,size,true,car,2100),"backwards clock accepted");
    require(p.publish(7,size,true,{{1,"truck\"\\\n\xff",.9f,0,0,20,20}},2400),"escaped name");
    const std::vector<Detection> many(40,Detection{1,std::string(100,'x'),.9f,0,0,20,20});
    require(p.publish(8,size,true,many,2600),"bounded frame");
    require(!p.publish(9,{0,720},true,car,2800),"invalid dimensions accepted");
    require(!p.publish(9007199254740992ULL,size,true,car,2800),"unsafe integer accepted");
    require(p.publish(9,size,true,car,2800),"continue after invalid input");
    rd01::ObservationPublisher restarted;
    require(restarted.publish(0,size,true,car,3000),"restart first frame");
    require(restarted.publish(1,size,true,car,3200),"restart second frame");
    std::cout<<"{\"published_packets\":12,\"publisher_cases\":18}\n";
}
