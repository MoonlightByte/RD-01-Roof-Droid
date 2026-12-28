#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="${RD_OUT:-$HOME/rd01-build/pico-update-09/out}"
flags=(-g -O2 -Wall -Wextra -Werror -Ivendor/src -Ivendor/src/optional -Iupdate)
cc "${flags[@]}" -c vendor/src/monocypher.c -o "$out/core.o"
cc "${flags[@]}" -c vendor/src/optional/monocypher-ed25519.c -o "$out/ed.o"
c++ -std=c++17 "${flags[@]}" tests/peer.cpp "$out/core.o" "$out/ed.o" -o "$out/peer"
python3 -B tests/serial_check.py "$out"
