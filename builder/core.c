// Small CPU-only inference primitives for the one-speaker Caramel compiler.
// All addresses are owned by the worker's arena. No filesystem, network or libc.
#include "matrix.h"
#include <stdint.h>
#define API(name) __attribute__((export_name(#name)))
#define loop(i, n) for (int i = 0; i < (n); ++i)

typedef uint8_t byte;
typedef union {
    float f;
    uint32_t u;
} Bits;

API(product) void product(const float *a, const float *b, float *c, int m, int n, int k) {
    mul(a, b, c, m, n, k);
}

// A freestanding build may turn short aligned loops into these intrinsics.
__attribute__((noinline)) void *memcpy(void *out, const void *in, __SIZE_TYPE__ length) {
    byte *d = out;
    const byte *s = in;
    for (__SIZE_TYPE__ i = 0; i < length; ++i)
        d[i] = s[i];
    return out;
}
__attribute__((noinline)) void *memset(void *out, int c, __SIZE_TYPE__ length) {
    byte *p = out;
    for (__SIZE_TYPE__ i = 0; i < length; ++i)
        p[i] = c;
    return out;
}

static inline float fromhalf(uint16_t h) {
    uint32_t v = h & 32767;
    float x = v < 1024 ? v * 0x1p-24f : (Bits){.u = (v << 13) + (112u << 23)}.f;
    return h & 32768 ? -x : x;
}

static inline uint16_t tohalf(float x) {
    uint32_t f = (Bits){.f = x}.u;
    uint32_t sign = (f >> 16) & 32768;
    uint32_t v = f & 0x7fffffff;
    if (v < (113u << 23))
        return sign | (uint16_t)__builtin_nearbyintf(__builtin_fabsf(x) * 0x1p24f);
    if (v >= (143u << 23))
        return sign | 0x7c00;
    return sign | ((v - (112u << 23) + 4095 + ((v >> 13) & 1)) >> 13);
}

API(unpack) void unpack(const byte *src, float *out, int n, int type) {
    if (type == 1) {
        const uint16_t *h = (const uint16_t *)src;
        loop(i, n) out[i] = fromhalf(h[i]);
        return;
    }
    for (int i = 0; i < n; i += 32) {
        float d = fromhalf(src[0] | (src[1] << 8));
        src += 2;
        if (type == 2) {
            loop(j, 16) {
                out[i + j] = ((src[j] & 15) - 8) * d;
                out[i + 16 + j] = ((src[j] >> 4) - 8) * d;
            }
            src += 16;
        } else {
            loop(j, 32) out[i + j] = (int8_t)src[j] * d;
            src += 32;
        }
    }
}

API(q4) void q4(const float *x, byte *packed, int n) {
    for (int i = 0; i < n; i += 32) {
        float peak = 0;
        loop(j, 32) if (__builtin_fabsf(x[i + j]) > __builtin_fabsf(peak)) peak = x[i + j];
        float d = peak / (-8.f);
        uint16_t half = tohalf(d);
        packed[0] = half & 255;
        packed[1] = half >> 8;
        float inv = d == 0 ? 0 : 1.f / d;
        loop(j, 16) {
            int a = (int)(x[i + j] * inv + 8.5f), b = (int)(x[i + 16 + j] * inv + 8.5f);
            packed[j + 2] = (a > 15 ? 15 : a) | ((b > 15 ? 15 : b) << 4);
        }
        packed += 18;
    }
}

API(add) void add(float *restrict x, const float *restrict z, int n) {
    loop(i, n) x[i] += z[i];
}
API(bias) void bias(float *restrict x, const float *restrict b, int m, int n) {
    loop(i, m) loop(j, n) x[i * n + j] += b[j];
}
API(sum) void sum(float *restrict x, const float *restrict y, const float *restrict b, int m, int n) {
    loop(i, m) loop(j, n) x[i * n + j] += y[i * n + j] + b[j];
}

// Causal AudioVAE. This first short filter consumes one channel.
API(stem) void stem(const float *signal, const float *w, const float *b, float *out, int m) {
    loop(r, m) loop(j, 128) {
        float y = 0;
        for (int s = r < 6 ? 6 - r : 0; s < 7; ++s)
            y += signal[r - 6 + s] * w[j * 7 + s];
        out[r * 128 + j] = y + b[j];
    }
}

// Snake uses sin(x)^2. Reduce modulo pi, then evaluate an odd polynomial
// on [-pi/2, pi/2]. Split pi keeps FP32 phase accurate after reduction.
API(snake) void snake(float *out, const float *x, const float *a, const float *b, int m, int n) {
    loop(i, m) loop(j, n) {
        float v = x[i * n + j], t = v * a[j];
        float q = __builtin_nearbyintf(t * 0.31830988618379f);
        t = (t - q * 3.140625f) - q * 0.00096765358979323846f;
        float z = t * t;
        float p = -2.505075969e-8f;
        p = 2.75573143e-6f + z * p;
        p = -1.98412701e-4f + z * p;
        p = 8.333333768e-3f + z * p;
        p = -1.666666716e-1f + z * p;
        float s = t + t * z * p;
        out[i * n + j] = v + (s * s) * b[j];
    }
}

// Reverse order allows the seven-tap depthwise convolutions to work in place.
API(depth)
void depth(float *restrict x, const float *restrict taps, const float *restrict b, int m, int n,
           int dilation) {
    for (int r = m - 1; r >= 0; r--) {
        int first = r >= 6 * dilation ? 0 : 6 - r / dilation;
        loop(j, n) {
            float v = 0;
            for (int s = first; s < 7; s++)
                v += x[(r - (6 - s) * dilation) * n + j] * taps[j * 7 + s];
            x[r * n + j] = v + b[j];
        }
    }
}

// Time-major activations -> channel-major receptive fields for one matrix tile.
API(windows)
void windows(const float *restrict x, float *restrict out, int n, int offset, int m, int width, int stride) {
    loop(i, m) {
        int row = (offset + i + 1) * stride - width;
        loop(j, n) loop(s, width) out[(i * n + j) * width + s] = row + s < 0 ? 0.f : x[(row + s) * n + j];
    }
}

API(norm) void norm(float *out, const float *x, const float *w, int m, int n) {
    loop(i, m) {
        double ss = 0;
        loop(j, n) ss += x[i * n + j] * x[i * n + j];
        float inv = 1.f / __builtin_sqrtf((float)(ss / n) + 1e-5f);
        loop(j, n) out[i * n + j] = x[i * n + j] * inv * w[j];
    }
}

// FP32 exp for attention, SiLU and quantized tanh. Outside this range each
// sigmoid already rounds to a boundary in float precision.
static inline float ex(float f) {
    if (f < -80.f)
        return 0;
    if (f > 80.f)
        return 0x1p116f;
    float q = __builtin_nearbyintf(f * 1.44269504089f);
    float x = (f - q * 0.693359375f) + q * 0.00021219444005469f;
    float z =
        1.f +
        x * (1.f + x * (.5f + x * (1.f / 6.f +
                                   x * (1.f / 24.f + x * (1.f / 120.f + x * (1.f / 720.f + x / 5040.f))))));
    return z * (Bits){.u = (uint32_t)((int)q + 127) << 23}.f;
}

API(gate) void gate(float *restrict g, const float *restrict up, int n) {
    loop(i, n) g[i] = (g[i] / (1.f + ex(-g[i]))) * up[i];
}
API(fsq) void fsq(float *x, int n) {
    loop(i, n) {
        float y = 2.f / (1.f + ex(-2.f * x[i])) - 1.f;
        x[i] = __builtin_nearbyintf(y * 9.f) / 9.f;
    }
}

// Each row has [position, prefix start, prefix length, branch start, branch
// length]. Forty-eight calibration sequences share two causal prefixes. The
// local transformer uses only 5-row bidirectional branches.
static void rotate(float *x, const float *phase, int heads, int local) {
    loop(h, heads) {
        float *v = x + 128 * h;
        loop(k, 64) {
            int l = local ? k : 2 * k, r = local ? k + 64 : 2 * k + 1;
            float a = v[l], b = v[r];
            v[l] = a * phase[k] - b * phase[k + 64];
            v[r] = b * phase[k] + a * phase[k + 64];
        }
    }
}

API(attend)
void attend(float *restrict q, float *restrict k, const float *restrict v, const int *restrict plan,
            const float *restrict angles, int rows, int local) {
    loop(i, rows) {
        const float *phase = angles + 128 * plan[5 * i];
        rotate(q + 2048 * i, phase, 16, local);
        rotate(k + 256 * i, phase, 2, local);
    }
    loop(i, rows) {
        const int *p = plan + 5 * i;
        int n = p[2] + p[4];
        int pos[128];
        if (n > 128 || n < 1)
            __builtin_trap();
        loop(j, n) pos[j] = 256 * (j < p[2] ? p[1] + j : p[3] + j - p[2]);
        loop(h, 16) {
            float scores[128], mx = -1e30f;
            float *query = q + i * 2048 + h * 128;
            const int kv = 128 * (h / 8);
            loop(j, n) {
                const float *key = k + pos[j] + kv;
                float a = 0, b = 0, c = 0, d = 0;
                for (int t = 0; t < 128; t += 4) {
                    a += query[t] * key[t];
                    b += query[t + 1] * key[t + 1];
                    c += query[t + 2] * key[t + 2];
                    d += query[t + 3] * key[t + 3];
                }
                scores[j] = ((a + b) + (c + d)) * 0.0883883476483f;
                mx = scores[j] > mx ? scores[j] : mx;
            }
            float total = 0;
            loop(j, n) total += scores[j] = ex(scores[j] - mx);
            float inv = 1.f / total;
            loop(c, 128) query[c] = 0.f;
            loop(j, n) {
                const float *value = v + pos[j] + kv;
                float s = scores[j] * inv;
                loop(c, 128) query[c] += s * value[c];
            }
        }
    }
}

// Tiny matrix operations for forming and solving the voice correction.
API(transpose) void transpose(const float *restrict x, float *restrict y, int m, int n) {
    for (int i = 0; i < m; i += 32)
        for (int j = 0; j < n; j += 32)
            for (int r = i; r < m && r < i + 32; r++)
                for (int c = j; c < n && c < j + 32; c++)
                    y[c * m + r] = x[r * n + c];
}

API(subtract) void subtract(float *restrict x, const float *restrict y, int n) {
    loop(i, n) x[i] -= y[i];
}

// Return (gram + penalty * I)^-1 rhs by Cholesky, using FP64 for the factor
// and triangular solves. The right hand sides are stored one per row.
API(solve) int solve(const float *gram, float *rhs, int n, int rows, double penalty, double *L, double *buf) {
    loop(i, n) {
        for (int j = 0; j <= i; j++) {
            double x = .5 * ((double)gram[i * n + j] + gram[j * n + i]);
            loop(k, j) x -= L[i * n + k] * L[j * n + k];
            if (i == j) {
                x += penalty;
                if (!(x > 0))
                    return 0;
                L[i * n + j] = __builtin_sqrt(x);
            } else
                L[i * n + j] = x / L[j * n + j];
        }
    }
    loop(r, rows) {
        float *row = rhs + r * n;
        loop(i, n) {
            double v = row[i];
            loop(j, i) v -= L[i * n + j] * buf[j];
            buf[i] = v / L[i * n + i];
        }
        for (int i = n - 1; i >= 0; i--) {
            double v = buf[i];
            for (int j = i + 1; j < n; j++)
                v -= L[j * n + i] * buf[j];
            buf[i] = v / L[i * n + i];
            row[i] = (float)buf[i];
        }
    }
    return 1;
}

API(correct) int correct(const float *base, const float *edit, uint16_t *out, int width) {
    loop(i, width) loop(j, 2 * width) {
        int idx = i * 2 * width + j;
        float y = base[idx] + (j < width ? edit[i * width + j] : 0.f);
        if (!(y >= -65504 && y <= 65504))
            return 0;
        out[idx] = tohalf(y);
    }
    return 1;
}
