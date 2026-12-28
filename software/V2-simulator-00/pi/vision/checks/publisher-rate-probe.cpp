// The publisher's rate setting. Builds on any Linux with the stand-in headers in
// checks/stub (no libcamera needed):
//   g++ -std=c++17 -I<stub> -I<camera> publisher-rate-probe.cpp -o rate-probe && ./rate-probe
#include <cstdlib>
#include <iostream>
#include "rd01_observation_publisher.hpp"
void require(bool ok,const char *why){if(!ok)throw std::runtime_error(why);}
unsigned count(rd01::ObservationPublisher &p,uint64_t step,uint64_t span){
    // A camera that offers a result every `step` ms for `span` ms.
    static uint64_t sequence=0,origin=0;
    origin+=1000000;
    const libcamera::Size size{1280,720};
    const std::vector<Detection> car{{1,"car",.9f,320,250,200,180}};
    unsigned sent=0;
    for(uint64_t t=0;t<span;t+=step)if(p.publish(++sequence,size,true,car,origin+t))sent++;
    return sent;
}
int main(){
    unsetenv("RD01_OBSERVATION_MS");
    require(rd01::observation_interval_ms()==180,"default is 180 ms");
    for(const char *bad:{"","49","1001","-100","100ms","1e2","abc"," 100","100 ","99999999999999999999"}){
        setenv("RD01_OBSERVATION_MS",bad,1);
        require(rd01::observation_interval_ms()==180,"a bad setting keeps 180 ms");
    }
    for(const auto &[text,value]:{std::pair<const char*,uint64_t>{"50",50},{"100",100},{"180",180},{"1000",1000}}){
        setenv("RD01_OBSERVATION_MS",text,1);
        require(rd01::observation_interval_ms()==value,"a good setting is used");
    }
    unsetenv("RD01_OBSERVATION_MS");
    rd01::ObservationPublisher unchanged;                       // as built today
    const unsigned at180=count(unchanged,33,3000);              // a 30 pictures/s camera for 3 s
    setenv("RD01_OBSERVATION_MS","100",1);
    rd01::ObservationPublisher faster;
    const unsigned at100=count(faster,33,3000);
    rd01::ObservationPublisher fixed(66);
    const unsigned at66=count(fixed,33,3000);
    require(at180==16,"180 ms: every sixth picture of a 30/s camera");   // 198 ms apart
    require(at100==23,"100 ms: every fourth picture");                   // 132 ms apart
    require(at66==46,"66 ms: every second picture");
    // Never closer than the setting, whatever the camera offers.
    const libcamera::Size size{1280,720};
    rd01::ObservationPublisher p(100);
    require(p.publish(1,size,true,{},5000),"first");
    require(!p.publish(2,size,true,{},5099),"99 ms later is held back");
    require(p.publish(3,size,true,{},5100),"100 ms later is sent");
    std::cout<<"{\"default_ms\":180,\"results_in_3_s_at_180\":"<<at180<<",\"at_100\":"<<at100<<",\"at_66\":"<<at66
             <<",\"bad_settings_refused\":10,\"good_settings\":4}\n";
}
