#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${ZIG:=zig}"
build() {
    out=$1
    shift
    "$ZIG" cc -target wasm32-freestanding -std=c11 -O3 -msimd128 "$@" \
        -ffreestanding -nostdlib -fno-builtin -Wall -Wextra -Werror \
        -Wl,--no-entry -Wl,--export=__heap_base -Wl,--export-memory -s -o "$out" core.c
}
build core.wasm
build fused.wasm -mrelaxed-simd
