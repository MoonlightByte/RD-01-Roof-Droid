// RD01 bounded localhost transport, shared by the camera stage and native tests.
#pragma once
#include <algorithm>
#include <arpa/inet.h>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <iomanip>
#include <locale>
#include <mutex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
#include <vector>
#include "post_processing_stages/object_detect.hpp"

namespace rd01 {
inline uint64_t monotonic_ms() {
    timespec t{};
    if (clock_gettime(CLOCK_MONOTONIC, &t) != 0) throw std::runtime_error("RD01 clock");
    return uint64_t(t.tv_sec) * 1000 + uint64_t(t.tv_nsec) / 1000000;
}
inline std::string json_string(const std::string &s) {
    std::string out="\"";
    for (const unsigned char c : s.substr(0,64)) {
        if(c=='"' || c=='\\'){out+='\\';out+=c;}
        else if(c>=32 && c<127)out+=c;
        else out+='?';
    }
    return out+'"';
}
// Least time between two published results. 180 ms unless the camera service sets
// RD01_OBSERVATION_MS to a whole number from 50 to 1000; anything else keeps 180.
inline uint64_t observation_interval_ms() {
    const char *text=std::getenv("RD01_OBSERVATION_MS");
    if(!text||*text<'0'||*text>'9')return 180;
    char *end=nullptr;
    const long value=std::strtol(text,&end,10);
    return *end||value<50||value>1000?180:uint64_t(value);
}
class ObservationPublisher {
    const uint64_t interval_;
    int socket_=-1;
    sockaddr_in destination_{};
    std::mutex mutex_;
    uint64_t previous_time_=0, previous_sequence_=0;
    bool sent_=false;
    std::string source_;
public:
    explicit ObservationPublisher(uint64_t interval=observation_interval_ms()):interval_(interval) {
        socket_=socket(AF_INET,SOCK_DGRAM|SOCK_NONBLOCK|SOCK_CLOEXEC,0);
        if(socket_<0)throw std::runtime_error("RD01 observation socket");
        destination_.sin_family=AF_INET;destination_.sin_port=htons(8765);
        inet_pton(AF_INET,"127.0.0.1",&destination_.sin_addr);
        static std::atomic<uint64_t> generations{0};
        source_=std::to_string(getpid())+'-'+std::to_string(monotonic_ms())+'-'+std::to_string(generations++);
    }
    ~ObservationPublisher(){if(socket_>=0)close(socket_);}
    ObservationPublisher(const ObservationPublisher&)=delete;
    ObservationPublisher& operator=(const ObservationPublisher&)=delete;
    bool publish(uint64_t sequence,const libcamera::Size &size,bool valid,
                 const std::vector<Detection> &objects,uint64_t now) {
        std::scoped_lock lock(mutex_);
        if(size.width<16||size.width>4096||size.height<16||size.height>4096||
           sequence>9007199254740991ULL||now>9007199254740991ULL)return false;
        // Worker completion order can differ from capture order.
        if(sent_&&(sequence<=previous_sequence_||now<previous_time_||now-previous_time_<interval_))return false;
        std::ostringstream out;out.imbue(std::locale::classic());out<<std::setprecision(5);
        out<<"{\"schema\":1,\"source\":"<<json_string(source_)
           <<",\"sequence\":"<<sequence<<",\"published_mono_ms\":"<<now
           <<",\"width\":"<<size.width<<",\"height\":"<<size.height
           <<",\"inference_valid\":"<<(valid?"true":"false")<<",\"detections\":[";
        unsigned count=0;
        if(valid)for(const auto &d:objects){
            if(count>=32)break;
            if(!std::isfinite(d.confidence)||d.confidence<0||d.confidence>1)continue;
            const int x=std::clamp(d.box.x,0,int(size.width));
            const int y=std::clamp(d.box.y,0,int(size.height));
            const int right=int(std::clamp<int64_t>(int64_t(d.box.x)+d.box.width,0,size.width));
            const int bottom=int(std::clamp<int64_t>(int64_t(d.box.y)+d.box.height,0,size.height));
            if(right<=x||bottom<=y)continue;
            if(count++)out<<',';
            out<<"{\"name\":"<<json_string(d.name)<<",\"confidence\":"<<d.confidence
               <<",\"x\":"<<x<<",\"y\":"<<y<<",\"w\":"<<right-x<<",\"h\":"<<bottom-y<<'}';
        }
        out<<"]}";const auto packet=out.str();
        if(packet.size()>12000)return false;
        // Drop rather than block capture. Throttle failed sends too; the receiver expires data.
        const auto bytes=sendto(socket_,packet.data(),packet.size(),MSG_DONTWAIT,
            reinterpret_cast<const sockaddr*>(&destination_),sizeof(destination_));
        previous_time_=now;previous_sequence_=sequence;sent_=true;
        return bytes==static_cast<ssize_t>(packet.size());
    }
};
}
