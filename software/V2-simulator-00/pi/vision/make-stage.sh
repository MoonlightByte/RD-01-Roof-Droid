#!/bin/bash
# Build a separate camera stage on a matching ARM64 development system.
# Usage: bash make-stage.sh /absolute/path/to/new-stage
set -euo pipefail
source_dir=$(cd "$(dirname "$0")" && pwd)
camera=/opt/rd01/camera
dest=${1:?provide an unused absolute staging directory}
[[ $dest = /* && ! -e $dest ]] || { echo "Expected an unused absolute directory" >&2; exit 1; }
mkdir -p "$dest/postproc"
g++ -std=c++20 -fPIC -O1 -pthread -shared -I"$camera/include/rpicam-apps" \
  $(pkg-config --cflags libcamera) "$source_dir/rd01_rate_stage.cpp" \
  -L"$camera/lib" -lrpicam_app -o "$dest/postproc/rd01-rate.so"
for so in "$camera"/lib/rpicam-apps-postproc/*.so; do
  ln -s "$so" "$dest/postproc/"
done
sed 's/"rd01_observations"/"rd01_rate_observations"/' \
  "$camera/share/rpi-camera-assets/rd01-observations.json" > "$dest/observations.json"
grep -q '"rd01_rate_observations"' "$dest/observations.json"
LD_LIBRARY_PATH="$camera/lib" python3 - "$dest/postproc" <<'PY'
import ctypes, sys
from pathlib import Path
ctypes.CDLL('librpicam_app.so', mode=ctypes.RTLD_GLOBAL)
for path in sorted(Path(sys.argv[1]).glob('*.so')):
    ctypes.CDLL(str(path),mode=ctypes.RTLD_GLOBAL)
    print('Loaded', path.name)
PY
