#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${RD_SIGNING_KEY:?Set RD_SIGNING_KEY to an absolute private key file outside the repo}"
: "${RD_RELEASE:?Provide an increasing positive 32-bit release number}"
[[ $RD_RELEASE =~ ^[1-9][0-9]{0,9}$ ]] && (( RD_RELEASE <= 4294967295 )) || exit 2
base="$HOME/rd01-build/commission-home"
export PICO_SDK_PATH="${PICO_SDK_PATH:-$base/pico-sdk}"
export PICO_TOOLCHAIN_PATH="${PICO_TOOLCHAIN_PATH:-$base/arm}"
out="${RD_OUT:-$HOME/rd01-build/pico-update-09/out}"
[[ "$out" == /* && "$RD_SIGNING_KEY" == /* ]] || exit 2
mkdir -p "$out"
python3 -B tools/key.py header "$RD_SIGNING_KEY" "$out"
cmake -S controller/pico -B "$out/target" -DKEY_DIR="$out" -DRELEASE="$RD_RELEASE" \
  -DPICO_BOARD=pico -DPICO_NO_PICOTOOL=1 -DPICO_SDK_FETCH_FROM_GIT=0 -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/target" --parallel 6
for name in loader app0 app1; do
  "$PICO_TOOLCHAIN_PATH/bin/arm-none-eabi-objcopy" -O binary "$out/target/$name.elf" "$out/$name.bin"
done
python3 -B tools/pack.py "$out" "$RD_SIGNING_KEY" "$RD_RELEASE"
echo "$RD_RELEASE" > "$out/release.txt"
