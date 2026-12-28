// RD01 observation export stage. Uses the BSD-2-Clause rpicam-apps stage API.
#include <memory>
#include <mutex>
#include "core/rpicam_app.hpp"
#include "post_processing_stages/post_processing_stage.hpp"
#include "rd01_observation_publisher.hpp"
#include "core/buffer_sync.hpp"
#define RD01_IN_CAMERA
#include "../encoder.hpp"

namespace {
class RD01Observations : public PostProcessingStage {
    std::unique_ptr<Encoder> direct_;
    uint64_t last_=0;
    bool first_=true;
    // The libcamera request stays owned until both V4L2 queues return.
    // Never borrow a camera buffer after Process returns.
    void picture(const CompletedRequestPtr& request){
        if(!first_ && request->sequence<=last_)return;
        first_=false;last_=request->sequence;
        if(!direct_->ready())throw std::runtime_error("AVC viewer service closed");
        if(!direct_->active)return;
        const auto *config=&stream_->configuration();
        auto *buffer=request->buffers.at(stream_);
        const auto &planes=buffer->planes();
        if(config->size.width!=W || config->size.height!=H || config->stride!=W ||
           config->pixelFormat.toString()!="YUV420" || planes.empty())
            throw std::runtime_error("Unexpected capture format");
        const int fd=planes[0].fd.get();
        unsigned length=0;
        for(const auto &plane:planes){
            if(plane.fd.get()!=fd || plane.offset!=length || plane.length>FRAME-length)
                throw std::runtime_error("Discontiguous camera buffer");
            length+=plane.length;
        }
        if(length!=FRAME)throw std::runtime_error("Bad YUV buffer size");
        if(direct_->adaptive){
            BufferReadSync read(app_,buffer);
            const auto &data=read.Get();
            if(data.empty() || data[0].size()<W*H)throw std::runtime_error("Short luma plane");
            direct_->setRate(direct_->scene.target(data[0].data()));
        }
        direct_->encode(fd);
    }
    libcamera::Stream *stream_=nullptr;
    std::mutex mutex_;
    std::unique_ptr<rd01::ObservationPublisher> publisher_;
public:
    explicit RD01Observations(RPiCamApp *app):PostProcessingStage(app){}
    const char *Name() const override {return "rd01_rate_observations";}
    void Configure() override {
        std::scoped_lock lock(mutex_);
        publisher_=std::make_unique<rd01::ObservationPublisher>();
        stream_=app_->GetMainStream();
        first_=true;
        direct_.reset();
        if(enabled("RD01_CAMERA_DMA")){
            if(fcntl(3,F_SETFL,O_NONBLOCK)<0 || fcntl(4,F_GETFL)<0)
                throw std::runtime_error("Missing AVC pipes");
            direct_=std::make_unique<Encoder>(true);
        }
    }
    bool Process(CompletedRequestPtr &request) override {
        std::scoped_lock lock(mutex_);
        if(!stream_ || !publisher_)return false;
        bool valid=false;
        request->post_process_metadata.Get("rd01.inference_valid",valid);
        std::vector<Detection> objects;
        if(valid)request->post_process_metadata.Get("object_detect.results",objects);
        publisher_->publish(request->sequence,stream_->configuration().size,valid,objects,rd01::monotonic_ms());
        if(direct_){
            try{picture(request);}
            catch(const std::exception &e){
                std::fprintf(stderr,"RD01 DMA: %s\n",e.what());
                // Stop before returning any in-flight buffer to the camera.
                direct_.reset();std::_Exit(1);
            }
        }
        return false;
    }
};
PostProcessingStage *create(RPiCamApp *app){return new RD01Observations(app);}
RegisterStage registration("rd01_rate_observations",&create);
}
