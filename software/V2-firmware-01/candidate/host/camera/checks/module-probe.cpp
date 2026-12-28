// Load the installed libraries without pretending this container has Pi hardware.
#include <dlfcn.h>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include "core/version.hpp"
#include "post_processing_stages/post_processing_stage.hpp"
int main(){
    for(const char *file:{"core-postproc.so","imx500-postproc.so"}){
        const auto path=std::string("/opt/rd01/camera/lib/rpicam-apps-postproc/")+file;
        if(!dlopen(path.c_str(),RTLD_NOW|RTLD_GLOBAL))throw std::runtime_error(dlerror());
    }
    const auto &stages=GetPostProcessingStages();
    if(!stages.contains("rd01_observations")||!stages.contains("imx500_object_detection"))
        throw std::runtime_error("Required stage not registered");
    std::unique_ptr<PostProcessingStage> exporter(stages.at("rd01_observations")(nullptr));
    if(std::string(exporter->Name())!="rd01_observations")throw std::runtime_error("Wrong exporter factory");
    std::cout<<"{\"rpicam_version\":\""<<RPiCamAppsVersion()
             <<"\",\"required_modules_loaded\":2,\"required_stages_registered\":2,\"hardware_camera_test\":false}\n";
}
