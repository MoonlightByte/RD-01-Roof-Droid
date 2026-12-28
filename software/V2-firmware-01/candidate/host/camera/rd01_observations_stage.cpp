// RD01 observation export stage. Uses the BSD-2-Clause rpicam-apps stage API.
#include <memory>
#include <mutex>
#include "core/rpicam_app.hpp"
#include "post_processing_stages/post_processing_stage.hpp"
#include "rd01_observation_publisher.hpp"

namespace {
class RD01Observations : public PostProcessingStage {
    libcamera::Stream *stream_=nullptr;
    std::mutex mutex_;
    std::unique_ptr<rd01::ObservationPublisher> publisher_;
public:
    explicit RD01Observations(RPiCamApp *app):PostProcessingStage(app){}
    const char *Name() const override {return "rd01_observations";}
    void Configure() override {
        std::scoped_lock lock(mutex_);
        publisher_=std::make_unique<rd01::ObservationPublisher>();
        stream_=app_->GetMainStream();
    }
    bool Process(CompletedRequestPtr &request) override {
        std::scoped_lock lock(mutex_);
        if(!stream_ || !publisher_)return false;
        bool valid=false;
        request->post_process_metadata.Get("rd01.inference_valid",valid);
        std::vector<Detection> objects;
        if(valid)request->post_process_metadata.Get("object_detect.results",objects);
        publisher_->publish(request->sequence,stream_->configuration().size,valid,objects,rd01::monotonic_ms());
        return false;
    }
};
PostProcessingStage *create(RPiCamApp *app){return new RD01Observations(app);}
RegisterStage registration("rd01_observations",&create);
}
