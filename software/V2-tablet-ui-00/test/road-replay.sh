#!/bin/bash
# The two private paths are a recorder log and a new report directory.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
fw=$here/../../V2-pico-update-09/controller
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sed '/^int main(/,$d' "$fw/test/v2_control_tests.cpp" > "$work/rig-fixture.hpp"
c++ -I"$work" -std=c++17 -O2 -I"$fw/include" -I"$fw/pico" -I"$fw/test" -I"$fw/test/fake" "$here/road-rig.cpp" -o "$work/rig"
node "$here/road-replay.mjs" "${1:?recording}" "${2:?report folder}" "$work/rig"
