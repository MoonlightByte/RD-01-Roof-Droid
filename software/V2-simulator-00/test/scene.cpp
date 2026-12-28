// Standalone Linux test. Only exercise the luminance policy, with no devices.
#define main encoder_main
#include "../pi/continuous.cpp"
#undef main
#include <cassert>
#include <vector>
int main(){
    Scene scene;
    std::vector<unsigned char> y(W*H,80);
    for(int i=0;i<60;++i)assert(scene.target(y.data())==4000000);
    assert(scene.target(y.data())==2500000);
    for(auto &v:y)v+=17;
    assert(scene.target(y.data())==2500000);
    for(int i=0;i<14;++i)y[8*W+8+16*i]+=18;
    assert(scene.target(y.data())==2500000);
    for(int i=0;i<15;++i)y[8*W+8+16*i]+=18;
    assert(scene.target(y.data())==4000000);
    for(int i=0;i<59;++i)assert(scene.target(y.data())==4000000);
    assert(scene.target(y.data())==2500000);
    std::puts("PASS quiet hold, noise, threshold, immediate recovery and re-entry");
}
