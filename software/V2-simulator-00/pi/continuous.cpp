// One 1280x720 planar YUV camera stream. The IMX500 stays up across
// display changes. Input is raw video on stdin. Control fd 3 accepts
// 1 for start/IDR, 2 for pause. During pause a sentinel on the internal
// pipe confirms raw input is still flowing. Never send it to the viewer.
// On error the service supervisor restarts this same pipeline.
#include "encoder.hpp"
int main(){
    try{
        if(fcntl(3,F_SETFL,O_NONBLOCK)<0)fail("control pipe");
        Encoder encoder;
        while(encoder.frame()){}
        return 0;
    }catch(const std::exception &e){std::fprintf(stderr,"RD01 encoder: %s\n",e.what());return 1;}
}
