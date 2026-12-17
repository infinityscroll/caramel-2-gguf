#!/bin/sh
set -eu
cd "$(dirname "$0")"
# Optional. Recreate the checked-in, no-import SIMD kernel with Zig 0.14.1.
: "${ZIG:=zig}"
"$ZIG" cc -target wasm32-freestanding -std=c11 -O3 -msimd128 -ffreestanding \
  -fno-builtin -nostdlib -s -Wl,--no-entry -Wl,--export-memory \
  -Wl,--export=matvec -Wl,--export=__heap_base dot.c -o dot.wasm
