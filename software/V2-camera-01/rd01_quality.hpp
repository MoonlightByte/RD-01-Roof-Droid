#pragma once
#include <chrono>
#include <cstdlib>
#include <fstream>
#include <string>

// Each JPEG worker reads a small, atomically replaced file at most four times/s.
// This is the same Linux monotonic clock as the monitor. No frame is re-encoded.
inline int rd01_quality(int fallback)
{
    using namespace std::chrono;
    const auto now = duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
    static thread_local long long check = 0, expires = 0;
    static thread_local int quality = 0;
    if (now >= check) {
        check = now + 250;
        expires = 0;
        const char *dir = std::getenv("RD01_CAMERA_DIR");
        if (dir && *dir) {
            std::ifstream input(std::string(dir) + "/stream-quality");
            long long until;
            int value;
            if (input >> until >> value && until > now && until <= now + 5000 &&
                (value == 34 || value == 42 || value == 50)) {
                quality = value;
                expires = until;
            }
        }
    }
    return now < expires ? quality : fallback;
}
