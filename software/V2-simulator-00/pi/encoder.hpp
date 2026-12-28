#pragma once
#include <linux/videodev2.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <fcntl.h>
#include <poll.h>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <stdexcept>
#include <system_error>
#include <cstdint>

namespace {
constexpr unsigned W=1280,H=720,FRAME=W*H*3/2,MAX=1<<20;
constexpr auto IN=V4L2_BUF_TYPE_VIDEO_OUTPUT_MPLANE;
constexpr auto OUT=V4L2_BUF_TYPE_VIDEO_CAPTURE_MPLANE;
[[noreturn]] void fail(const char *op) {throw std::system_error(errno,std::generic_category(),op);}
void call(int fd,unsigned long op,void *arg,const char *name) {
    while(ioctl(fd,op,arg)<0) if(errno!=EINTR)fail(name);
}
// The integrated postprocessor has its own pipe. Keep camera log output separate.
#ifdef RD01_IN_CAMERA
constexpr int streamFd=4;
#else
constexpr int streamFd=1;
#endif
void writeAll(const void *buf,size_t left) {
    auto p=static_cast<const char*>(buf);
    while(left){
        ssize_t n=write(streamFd,p,left);
        if(n<0&&errno==EINTR)continue;
        if(n<=0)fail("write picture");
        p+=n;left-=n;
    }
}
struct Device {
    int fd=open("/dev/video11",O_RDWR|O_NONBLOCK|O_CLOEXEC);
    Device(){if(fd<0)fail("open encoder");}
    ~Device(){close(fd);}
};
struct Plane {
    void *mem=MAP_FAILED;
    unsigned length=0;
    ~Plane(){if(mem!=MAP_FAILED)munmap(mem,length);}
};
struct Queue {
    int fd;
    v4l2_buf_type type;
    std::unique_ptr<Plane[]> planes;
    unsigned count=0;
    bool streaming=false;
    v4l2_memory memory=V4L2_MEMORY_MMAP;
    Queue(int fd,v4l2_buf_type type,unsigned format):fd(fd),type(type){
        v4l2_format f{};f.type=type;
        auto &pix=f.fmt.pix_mp;
        pix.width=W;pix.height=H;pix.pixelformat=format;pix.num_planes=1;
        pix.field=V4L2_FIELD_NONE;pix.colorspace=V4L2_COLORSPACE_REC709;
        pix.plane_fmt[0].sizeimage=type==IN?FRAME:MAX;
        call(fd,VIDIOC_S_FMT,&f,"set format");
        if(pix.pixelformat!=format||pix.num_planes!=1||pix.width!=W||pix.height!=H||
            (type==IN&&pix.plane_fmt[0].bytesperline!=W))throw std::runtime_error("unexpected encoder layout");
    }
    void allocate(bool direct=false){
        if(direct)memory=V4L2_MEMORY_DMABUF;
        v4l2_requestbuffers req{};req.type=type;req.memory=memory;req.count=3;
        call(fd,VIDIOC_REQBUFS,&req,"request buffers");
        if(!req.count||req.count>16)throw std::runtime_error("unexpected buffer count");
        count=req.count;planes.reset(new Plane[count]);
        for(unsigned i=0;!direct&&i<count;i++){
            v4l2_plane p{};auto b=buffer(i,p);
            call(fd,VIDIOC_QUERYBUF,&b,"query buffer");
            auto &slot=planes[i];slot.length=p.length;
            if(type==IN&&p.length<FRAME)throw std::runtime_error("short input plane");
            slot.mem=mmap(nullptr,p.length,PROT_READ|PROT_WRITE,MAP_SHARED,fd,p.m.mem_offset);
            if(slot.mem==MAP_FAILED)fail("map");
            if(type==OUT)enqueue(i);
        }
        call(fd,VIDIOC_STREAMON,&type,"stream on");streaming=true;
    }
    ~Queue(){if(streaming)ioctl(fd,VIDIOC_STREAMOFF,&type);}
    v4l2_buffer buffer(unsigned i,v4l2_plane &p){
        v4l2_buffer b{};b.type=type;b.memory=memory;b.index=i;b.length=1;b.m.planes=&p;
        return b;
    }
    void enqueue(unsigned i,int dma=-1){
        v4l2_plane p{};auto b=buffer(i,p);
        p.length=planes[i].length;p.bytesused=type==IN?FRAME:0;b.field=V4L2_FIELD_NONE;
        if(memory==V4L2_MEMORY_DMABUF){p.m.fd=dma;p.length=FRAME;}
        call(fd,VIDIOC_QBUF,&b,"queue");
    }
    void finish(){
        v4l2_plane p{};auto b=buffer(0,p);
        call(fd,VIDIOC_DQBUF,&b,"dequeue");
        if(b.index>=count||(b.flags&V4L2_BUF_FLAG_ERROR))throw std::runtime_error("encoder buffer error");
        if(type==IN)return;
        unsigned size=p.bytesused;
        if(size<4||size>MAX||size>planes[b.index].length||p.data_offset)
            throw std::runtime_error("bad picture length");
        uint32_t header=htonl(size);
        writeAll(&header,4);writeAll(planes[b.index].mem,size);
        enqueue(b.index);
    }
};
bool enabled(const char* name){
    const char* v=std::getenv(name);
    return v && v[0]=='1' && v[1]==0;
}
struct Scene {
    // Sample the Y plane only. After three quiet seconds reduce the target.
    // Restore full bandwidth on the very first moving frame or a new join.
    unsigned char previous[80*45]{};
    unsigned quiet=0;
    int target(const unsigned char* y){
        unsigned changed=0,i=0;
        for(unsigned row=8;row<H;row+=16)for(unsigned col=8;col<W;col+=16){
            auto value=y[row*W+col];
            if(std::abs(int(value)-previous[i])>=18)++changed;
            previous[i++]=value;
        }
        if(changed>=15)quiet=0;
        else if(quiet<60)++quiet;
        return quiet>=60?2500000:4000000;
    }
};
struct Encoder{
    Scene scene;
    const bool idle=enabled("RD01_IDLE_AVC");
    bool active=!idle,adaptive=enabled("RD01_ADAPTIVE_AVC");
    unsigned skipped=0;
    int bitrate=4000000;
    void setRate(int target){
        if(target==bitrate)return;
        try{control(V4L2_CID_MPEG_VIDEO_BITRATE,target);}
        catch(const std::system_error&){
            if(target==4000000)throw;
            adaptive=false;
            std::fprintf(stderr,"RD01 adaptive rate unavailable\n");
            return;
        }
        bitrate=target;
    }
    void command(unsigned char c){
        if(c==2 && idle){active=false;skipped=0;}
        if(c==1){
            active=true;scene.quiet=0;
            setRate(4000000);
            control(V4L2_CID_MPEG_VIDEO_FORCE_KEY_FRAME,1);
        }
    }
    Device device;
    Queue in,out;
    void control(unsigned id,int value){
        v4l2_control c{};c.id=id;c.value=value;call(device.fd,VIDIOC_S_CTRL,&c,"encoder setting");
    }
    explicit Encoder(bool direct=false):in(device.fd,IN,V4L2_PIX_FMT_YUV420),
        out(device.fd,OUT,V4L2_PIX_FMT_H264){
        control(V4L2_CID_MPEG_VIDEO_BITRATE,4000000);
        control(V4L2_CID_MPEG_VIDEO_REPEAT_SEQ_HEADER,1);
        control(V4L2_CID_MPEG_VIDEO_H264_PROFILE,V4L2_MPEG_VIDEO_H264_PROFILE_BASELINE);
        control(V4L2_CID_MPEG_VIDEO_H264_I_PERIOD,20);
        v4l2_streamparm s{};s.type=IN;s.parm.output.timeperframe={1,20};
        call(device.fd,VIDIOC_S_PARM,&s,"set frame rate");
        in.allocate(direct);out.allocate();
    }
    bool frame(){
        auto ptr=static_cast<char*>(in.planes[0].mem);
        size_t left=FRAME;
        while(left){
            auto n=read(0,ptr,left);
            if(n<0&&errno==EINTR)continue;
            if(n<0)fail("read frame");
            if(n==0)return false;
            ptr+=n;left-=n;
        }
        if(!ready())return false;
        if(active){
            if(adaptive)setRate(scene.target(static_cast<const unsigned char*>(in.planes[0].mem)));
            encode(-1);
        }
        return true;
    }
    bool ready(){
        unsigned char commands[64];
        ssize_t received;
        do { received=read(3,commands,sizeof commands); } while(received<0&&errno==EINTR);
        if(received==0)return false;
        if(received<0&&errno!=EAGAIN)fail("control pipe");
        for(ssize_t i=0;i<received;++i)command(commands[i]);
        if(!active){
            if(++skipped==20){
                skipped=0;
                const uint32_t heartbeat=UINT32_MAX;
                writeAll(&heartbeat,4);
            }
            return true;
        }
        return true;
    }
    void encode(int dma){
        in.enqueue(0,dma);
        short events=POLLIN|POLLOUT;
        while(events){
            pollfd p{device.fd,events,0};
            int n=poll(&p,1,1000);
            if(n<0&&errno==EINTR)continue;
            if(n<=0||!(p.revents&events))throw std::runtime_error("encoder stalled");
            if(p.revents&POLLIN)out.finish();
            if(p.revents&POLLOUT)in.finish();
            events&=~p.revents;
        }
    }
};
}
