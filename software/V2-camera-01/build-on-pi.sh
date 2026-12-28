#!/bin/bash
# Builds the RD01 camera program on the Pi itself (one compile job: a Pi 3 or Zero 2 has little memory).
# Needs the build packages listed in README.md. Installs nothing: the result is staged in ~/rd01/camera-stage.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=${RD01_CAMERA_WORK:-$HOME/rd01/camera-build}
rm -rf "$work" && mkdir -p "$work"
git clone -q --depth 1 --branch v1.15.0 https://github.com/raspberrypi/rpicam-apps.git "$work/rpicam-apps"
node "$here/prepare-rpicam.mjs" "$work/rpicam-apps"
meson setup "$work/build" "$work/rpicam-apps" --prefix=/opt/rd01/camera --libdir=lib --buildtype=release \
  -Denable_libav=disabled -Denable_drm=disabled -Denable_egl=disabled -Denable_wayland=disabled \
  -Denable_qt=disabled -Denable_opencv=disabled -Denable_tflite=disabled -Denable_hailo=disabled -Denable_imx500=true
meson compile -C "$work/build" -j 1
rm -rf "$HOME/rd01/camera-stage"
DESTDIR="$HOME/rd01/camera-stage" meson install -C "$work/build"
echo "Staged in $HOME/rd01/camera-stage/opt/rd01/camera"
