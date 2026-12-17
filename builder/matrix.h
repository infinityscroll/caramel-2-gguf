// SPDX-License-Identifier: Apache-2.0
// Include in one C11 translation unit. Compile for WebAssembly with -msimd128.
// One scratch panel per module instance, intended for single-threaded inference.
#pragma once
#include <wasm_simd128.h>

enum { cm_nr = 32, cm_kc = 512, cm_vectors = cm_nr / 4 };
static _Alignas(16) float cm_panel[cm_kc * cm_nr];

// Transpose 32 rows of B at a time. A packed depth slice supplies 32
// contiguous coefficients to the two output rows in the inner loop.
static inline void cm_pack(const float *b, int k, int cols, int depth) {
    int j = 0;
    for (; j + 4 <= cols; j += 4) {
        const float *src = b + j * k;
        int t = 0;
        for (; t + 4 <= depth; t += 4) {
            float *dst = cm_panel + t * cm_nr + j;
            v128_t r0 = wasm_v128_load(src + t);
            v128_t r1 = wasm_v128_load(src + k + t);
            v128_t r2 = wasm_v128_load(src + 2 * k + t);
            v128_t r3 = wasm_v128_load(src + 3 * k + t);
            v128_t a0 = wasm_i32x4_shuffle(r0, r1, 0, 4, 1, 5);
            v128_t a1 = wasm_i32x4_shuffle(r0, r1, 2, 6, 3, 7);
            v128_t b0 = wasm_i32x4_shuffle(r2, r3, 0, 4, 1, 5);
            v128_t b1 = wasm_i32x4_shuffle(r2, r3, 2, 6, 3, 7);
            wasm_v128_store(dst, wasm_i64x2_shuffle(a0, b0, 0, 2));
            wasm_v128_store(dst + cm_nr, wasm_i64x2_shuffle(a0, b0, 1, 3));
            wasm_v128_store(dst + 2 * cm_nr, wasm_i64x2_shuffle(a1, b1, 0, 2));
            wasm_v128_store(dst + 3 * cm_nr, wasm_i64x2_shuffle(a1, b1, 1, 3));
        }
        for (; t < depth; ++t)
            for (int lane = 0; lane < 4; ++lane)
                cm_panel[t * cm_nr + j + lane] = src[lane * k + t];
    }
    for (; j < cm_nr; ++j)
        for (int t = 0; t < depth; ++t)
            cm_panel[t * cm_nr + j] = j < cols ? b[j * k + t] : 0.0f;
}

static inline v128_t cm_madd(v128_t x, v128_t w, v128_t sum) {
#if defined(__wasm_relaxed_simd__)
    // Optional -mrelaxed-simd allows one rounding instead of two.
    return wasm_f32x4_relaxed_madd(x, w, sum);
#else
    return wasm_f32x4_add(sum, wasm_f32x4_mul(x, w));
#endif
}

// Each SIMD lane accumulates one output, in increasing K order. Load C
// only for subsequent panels. Keep the 2 x 32 tile in registers between stores.
__attribute__((noinline)) static void cm_tile(const float *a, const float *packed, float *c, int k, int n,
                                              int depth, int add) {
    v128_t lo[cm_vectors], hi[cm_vectors];
#pragma clang loop unroll(full)
    for (int j = 0; j < cm_vectors; ++j) {
        lo[j] = add ? wasm_v128_load(c + 4 * j) : wasm_f32x4_splat(0);
        hi[j] = add ? wasm_v128_load(c + n + 4 * j) : wasm_f32x4_splat(0);
    }
#pragma clang loop unroll(disable)
    for (int t = 0; t < depth; ++t) {
        v128_t x = wasm_v128_load32_splat(a + t);
        v128_t y = wasm_v128_load32_splat(a + k + t);
#pragma clang loop unroll(full)
        for (int j = 0; j < cm_vectors; ++j) {
            v128_t w = wasm_v128_load(packed + 4 * j);
            lo[j] = cm_madd(x, w, lo[j]);
            hi[j] = cm_madd(y, w, hi[j]);
        }
        packed += cm_nr;
    }
#pragma clang loop unroll(full)
    for (int j = 0; j < cm_vectors; ++j) {
        wasm_v128_store(c + 4 * j, lo[j]);
        wasm_v128_store(c + n + 4 * j, hi[j]);
    }
}

// A single extra tile handles both boundaries. A zero stride repeats the
// last real input row. Only valid rows and columns are copied back to C.
static inline void cm_edge(const float *a, float *c, int rows, int cols, int k, int n, int depth, int add) {
    static _Alignas(16) float edge[2 * cm_nr];
    if (add)
        for (int i = 0; i < rows; ++i)
            for (int j = 0; j < cols; ++j)
                edge[i * cm_nr + j] = c[i * n + j];
    cm_tile(a, cm_panel, edge, rows == 2 ? k : 0, cm_nr, depth, add);
    for (int i = 0; i < rows; ++i)
        for (int j = 0; j < cols; ++j)
            c[i * n + j] = edge[i * cm_nr + j];
}

// C[m,n] = A[m,k] @ B[n,k]^T. Row-major, contiguous, nonoverlapping buffers.
void mul(const float *a, const float *b, float *c, int m, int n, int k) {
    if (m <= 0 || n <= 0)
        return;
    if (k == 0) {
        for (int i = 0; i < m * n; ++i)
            c[i] = 0.0f;
        return;
    }
    for (int p = 0; p < k; p += cm_kc) {
        int depth = k - p < cm_kc ? k - p : cm_kc;
        for (int j = 0; j < n; j += cm_nr) {
            int cols = n - j < cm_nr ? n - j : cm_nr;
            cm_pack(b + j * k + p, k, cols, depth);
            int i = 0;
            if (cols == cm_nr)
                for (; i + 1 < m; i += 2)
                    cm_tile(a + i * k + p, cm_panel, c + i * n + j, k, n, depth, p);
            for (; i < m; i += 2)
                cm_edge(a + i * k + p, c + i * n + j, i + 1 < m ? 2 : 1, cols, k, n, depth, p);
        }
    }
}
