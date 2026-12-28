# RD01 camera program, rebuilt for current Raspberry Pi OS

The sealed camera build (`V2-firmware-01/candidate/host/camera/build/`, rpicam-apps 1.12.0 on
libcamera 0.7) stopped loading in November 2026: installing `imx500-all` upgraded the Pi to
libcamera 0.8 and rpicam-apps 1.15.0. This folder applies the same RD01 changes to rpicam-apps
v1.15.0. The RD01 stage and publisher sources are copied unchanged from the sealed folder at
build time; nothing in the sealed folder is edited.

The changes are the sealed ones: an `rd01.inference_valid` flag in the IMX500 detection stage, the
`rd01_observations` stage that sends detections to the droid software on UDP 127.0.0.1:8765, and
the `rd01-observations.json` camera setup (threshold 0.6, at most 20 detections).

## Adaptive JPEG extension

The camera preparation script also installs [rd01_quality.hpp](rd01_quality.hpp) into the existing MJPEG encoder. The encoder samples an optional request in RD01_CAMERA_DIR/stream-quality at most four times per second per worker. Only quality 34, 42 and 50 with a valid monotonic expiry within five seconds are accepted. Missing or expired hints use the original camera option. The monitor option RD01_DYNAMIC_JPEG defaults off. Enable it only after installing this camera build.

Check the hint reader without camera hardware with the following commands.

    g++ -std=c++17 -Wall -Wextra -Werror test-quality.cpp -o /tmp/rd01-quality-test
    /tmp/rd01-quality-test

## Build on the Pi

Build packages (once):

    sudo apt install -y git meson ninja-build cmake libcamera-dev libboost-program-options-dev \
      libexif-dev libjpeg-dev libpng-dev libtiff-dev

Then, as the normal user (Node on the PATH), from the folder holding the copied `V2-firmware-01`
and `V2-camera-01`:

    bash V2-camera-01/build-on-pi.sh

It compiles one file at a time (1 GB Pi 3, 512 MB Zero 2 W) and stages the result in
`~/rd01/camera-stage/`. Install it with:

    sudo rm -rf /opt/rd01/camera && sudo cp -a ~/rd01/camera-stage/opt/rd01 /opt/

Check: `LD_LIBRARY_PATH=/opt/rd01/camera/lib /opt/rd01/camera/bin/rpicam-vid --version`.

Run it on the Pi with `V2-simulator-00/pi/rd01-camera.service`.
