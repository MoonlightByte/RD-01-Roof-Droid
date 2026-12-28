#!/usr/bin/env bash
# Make the one-time USB install and a newer, serial-only acceptance update.
set -euo pipefail
cd "$(dirname "$0")/.."
out="${RD_OUT:-$HOME/rd01-build/pico-update-09/out}"
if [[ -e "$out/acceptance" ]]; then
  echo "Use a new output directory to avoid replacing an existing pair" >&2
  exit 1
fi
export RD_OUT="$out"
RD_RELEASE=1 bash build.sh
cp "$out/loader.bin" "$out/loader-first.bin"
RD_RELEASE=2 bash build.sh
cmp "$out/loader.bin" "$out/loader-first.bin"
cmp "$out/packages/1/public.hex" "$out/packages/2/public.hex"
bash tests/host.sh
mkdir "$out/acceptance"
cp "$out/packages/1/first-install-1.uf2" "$out/packages/2/motion09-2.rdu" station/update.py "$out/public.hex" "$out/acceptance/"
(cd "$out/acceptance" && sha256sum first-install-1.uf2 motion09-2.rdu update.py public.hex > SHA256SUMS)
