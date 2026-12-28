// Stand-in for the two rpicam-apps / libcamera types the RD01 publisher uses, so its checks
// build on a computer without libcamera. Same field names and order as the real ones.
#pragma once
#include <string>
namespace libcamera {
struct Size { unsigned int width=0, height=0; };
struct Rectangle { int x=0, y=0; unsigned int width=0, height=0; };
}
struct Detection {
    Detection(int c,const std::string &n,float conf,int x,int y,int w,int h)
        : category(c),name(n),confidence(conf),box{x,y,(unsigned)w,(unsigned)h} {}
    int category;
    std::string name;
    float confidence;
    libcamera::Rectangle box;
};
