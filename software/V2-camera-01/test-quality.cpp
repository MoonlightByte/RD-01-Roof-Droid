// Standalone test on the build laptop. Use a private directory, never the camera's.
#include "rd01_quality.hpp"
#include <cassert>
#include <cstdio>
#include <thread>
#include <unistd.h>
int main()
{
    using namespace std::chrono;
    char dir[] = "/tmp/rd01-test-XXXXXX";
    if (!mkdtemp(dir) || setenv("RD01_CAMERA_DIR", dir, 1)) return 1;
    const auto path = std::string(dir) + "/stream-quality";
    const auto write = [&](int q, int lease_ms) {
        const auto now = duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
        std::ofstream(path) << now + lease_ms << ' ' << q << '\n';
    };
    write(42, 210);
    assert(rd01_quality(50) == 42);
    std::this_thread::sleep_for(milliseconds(280));
    assert(rd01_quality(50) == 50);
    for (const auto q : {100, 34, 50}) {
        write(q, 3000);
        std::this_thread::sleep_for(milliseconds(270));
        assert(rd01_quality(49) == (q == 100 ? 49 : q));
    }
    write(34, 60000);
    std::this_thread::sleep_for(milliseconds(270));
    assert(rd01_quality(49) == 49);
    return std::remove(path.c_str()) || rmdir(dir);
}
