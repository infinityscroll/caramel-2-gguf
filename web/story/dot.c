// SPDX-License-Identifier: Apache-2.0
// One WebAssembly instance per worker, no host imports. The longest row has
// 1408 columns. Weights are signed bytes followed by one f32 scale per 64.
#include <stdint.h>
#include <wasm_simd128.h>
static int16_t activation[1408];

static inline v128_t dot8(const int8_t *w,const int16_t *x){
    return wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8(w),wasm_v128_load(x));
}

void matvec(float *out,const float *x, const int8_t *w, int cols, int rows){
    const float *scales=(const float *)(w+cols*rows);
    float peak=1e-20f;
    for (int i=0;i<cols;i++){
        float v=__builtin_fabsf(x[i]);
        if(v>peak) peak=v;
    }
    float q=32760.0f/peak;
    for (int i=0;i<cols;i++){
        float v=x[i]*q;
        activation[i]=(int16_t)(v+__builtin_copysignf(0.5f,v));
    }
    // At most 64*32*32760 per group, safely inside a signed 32-bit dot.
    for(int row=0;row<rows;row++){
        v128_t sum=wasm_f32x4_splat(0);
        for(int i=0;i<cols;i+=64,w+=64){
            const int16_t *a=activation+i;
            v128_t d0=wasm_i32x4_add(dot8(w,a),dot8(w+8,a+8));
            v128_t d1=wasm_i32x4_add(dot8(w+16,a+16),dot8(w+24,a+24));
            v128_t d2=wasm_i32x4_add(dot8(w+32,a+32),dot8(w+40,a+40));
            v128_t d3=wasm_i32x4_add(dot8(w+48,a+48),dot8(w+56,a+56));
            v128_t group=wasm_i32x4_add(wasm_i32x4_add(d0,d1),wasm_i32x4_add(d2,d3));
            sum=wasm_f32x4_add(sum,wasm_f32x4_mul(wasm_f32x4_convert_i32x4(group),wasm_f32x4_splat(*scales++)));
        }
        float total=(wasm_f32x4_extract_lane(sum,0)+wasm_f32x4_extract_lane(sum,1))+
                    (wasm_f32x4_extract_lane(sum,2)+wasm_f32x4_extract_lane(sum,3));
        out[row]=total/q;
    }
}
