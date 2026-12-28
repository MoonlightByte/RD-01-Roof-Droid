// Host-only bridge to the firmware's synthetic step, Hall and temperature fixture.
// This is compiled without the RP2040 SDK. Standard input and output only.
#include "rig-fixture.hpp"
int main() {
    Rig r;
    C(r.home()); C(r.arrive()); C(r.control.referenced());
    r.largest_change=0;
    int elapsed=0, target=0;
    unsigned landings=0;
    while(std::scanf("%d %d",&elapsed,&target)==2) {
        C(elapsed>=0 && elapsed<=500);
        if(target!=999) {
            C(target>=-180 && target<=180);
            C(r.cmd(Action::Yaw,target*1000));
        }
        C(elapsed%5==0);
        for(int ms=0;ms<elapsed;ms+=5) {
            const float old=r.output.yaw_rate;
            r.pump(5);
            const float change=std::abs(r.output.yaw_rate-old);
            // Motion 09 zeros the residual below .01 deg/s at the target.
            // Separate that terminal tick from the 36 deg/s² travelling ramp.
            if(change>.1801f) {
                C(r.control.state()==State::Ready && r.output.yaw_rate==0.f && change<.1901f);
                ++landings;
            }
            C(std::abs(r.output.yaw_rate)<=18.001f);
        }
        C(!r.control.faults()); C(r.control.referenced()); C(r.control.permitted());
        std::printf("%.4f %.4f %d %u %.5f %u\n",r.control.yaw(r.i.phase),r.output.yaw_rate,
            int(r.control.state()==State::Ready),r.emitted,r.largest_change,landings);
        std::fflush(stdout);
    }
    return 0;
}
