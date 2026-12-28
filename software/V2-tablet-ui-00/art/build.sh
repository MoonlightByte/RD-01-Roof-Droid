#!/usr/bin/env bash
# Pass the path to the V2-release-01/STL directory from the mechanical tree.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
src=${1:-"$here/../../../droid/V2-release-01/STL"}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for part in M_BASE_HALF_Q1Q2_ASA_r11_SEAT M_BASE_HALF_Q3Q4_ASA_r11 M_WIPER_TPU_P2 29_Dome_shell_r12 28_Eye_bezel_and_hidden_arms_P3; do
    test -s "$src/$part.stl" || { echo "Missing $src/$part.stl" >&2; exit 1; }
    ln -s "$(realpath "$src/$part.stl")" "$tmp/$part.stl"
done
g++ -std=c++17 -O3 -fopenmp "$here/render.cpp" -o "$tmp/render" -l:libwebp.so.7
(cd "$tmp" && ./render)
g++ -std=c++17 -O3 -DPORTRAIT -fopenmp "$here/render.cpp" -o "$tmp/portrait" -l:libwebp.so.7
(cd "$tmp" && ./portrait)
install -m 0644 "$tmp/portrait.webp" "$here/../public/portrait.webp"
install -m 0644 "$tmp/rd01.webp" "$here/../public/rd01.webp"
