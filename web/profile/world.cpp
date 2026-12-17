// Bounded 16 kHz WORLD analysis for the compact acoustic speaker profile.
// See LICENSE.world. Instantiated once per utterance in the browser worker.
#include <algorithm>
#include <cmath>
#include <cstdlib>

#include "world/cheaptrick.h"
#include "world/d4c.h"
#include "world/dio.h"
#include "world/fft.h"
#include "world/stonemask.h"

// WORLD uses only array new/delete. An allocation failure traps in the
// disposable instance, so this module needs no filesystem or WASI imports.
void* operator new[](size_t n) {
  void* p = malloc(n);
  if (!p) __builtin_trap();
  return p;
}
void operator delete[](void* p) noexcept { free(p); }
void operator delete[](void* p, size_t) noexcept { free(p); }

namespace {
constexpr int rate = 16000, max_samples = 12 * rate;
constexpr int fft_size = 1024, bins = fft_size / 2 + 1;
constexpr int max_frames = 12 * 80 + 1;
float pcm[max_samples], result[88];
double x[max_samples], time_axis[max_frames], rough[max_frames], f0[max_frames];
double spectra[max_frames][bins], periodicity[max_frames][bins];
double* sp[max_frames];
double* ap[max_frames];
double energy[max_frames], log_hz[max_frames], cep[max_frames][40];

struct Stats {
  double sum = 0, sq = 0;
  int n = 0;
  void add(double v) {
    sum += v;
    sq += v * v;
    ++n;
  }
  double mean() const { return sum / n; }
  double sd() const { return sqrt(std::max(0., sq / n - mean() * mean())); }
};

double quantile(const double* values, int n, double q) {
  double sorted[max_frames];
  std::copy(values, values + n, sorted);
  std::sort(sorted, sorted + n);
  const double p = q * (n - 1);
  const int lo = static_cast<int>(p);
  return sorted[lo] + (p - lo) * (sorted[std::min(n - 1, lo + 1)] - sorted[lo]);
}

// Reproduce gaussian_filter1d(sigma=2, mode='reflect'), followed by
// find_peaks(distance=7, prominence=.45) on the log energy contour.
int syllable_peaks(int n, double floor) {
  double kernel[17], mass = 0, envelope[max_frames] = {};
  for (int k = -8; k <= 8; ++k) {
    kernel[k + 8] = exp(-k * k / 8.);
    mass += kernel[k + 8];
  }
  for (int i = 0; i < n; ++i) {
    for (int k = -8; k <= 8; ++k) {
      int j = i + k;
      if (j < 0) j = -j - 1;
      if (j >= n) j = 2 * n - j - 1;
      envelope[i] += std::max(energy[j], floor) * kernel[k + 8] / mass;
    }
  }
  int candidates[max_frames], count = 0;
  for (int i = 1; i < n - 1; ++i) {
    if (envelope[i] <= envelope[i - 1]) continue;
    int j = i;
    while (j + 1 < n && envelope[j + 1] == envelope[i]) ++j;
    if (j + 1 < n && envelope[j + 1] < envelope[i])
      candidates[count++] = (i + j) / 2;
    i = j;
  }
  std::sort(candidates, candidates + count,
            [&](int a, int b) { return envelope[a] > envelope[b]; });
  bool suppressed[max_frames] = {};
  int peaks = 0;
  for (int i = 0; i < count; ++i) {
    const int p = candidates[i];
    if (suppressed[p]) continue;
    for (int j = std::max(0, p - 6); j <= std::min(n - 1, p + 6); ++j)
      suppressed[j] = true;
    double left = envelope[p], right = left;
    for (int j = p - 1; j >= 0 && envelope[j] <= envelope[p]; --j)
      left = std::min(left, envelope[j]);
    for (int j = p + 1; j < n && envelope[j] <= envelope[p]; ++j)
      right = std::min(right, envelope[j]);
    if (envelope[p] - std::max(left, right) >= .45) ++peaks;
  }
  return peaks;
}

void cepstra(int n) {
  fft_complex log_spectrum[fft_size] = {};
  double tmp[fft_size];
  const fft_plan plan =
      fft_plan_dft_c2r_1d(fft_size, log_spectrum, tmp, FFT_ESTIMATE);
  for (int i = 0; i < n; ++i) {
    double total = 0;
    for (int k = 0; k < bins; ++k) {
      const double s = sp[i][k];
      total += s;
      log_spectrum[k][0] = log(std::clamp(s, 1e-13, 100.));
      log_spectrum[k][1] = 0;
    }
    fft_execute(plan);
    energy[i] = .5 * log(std::max(1e-14, total / bins));
    for (int k = 0; k < 40; ++k) cep[i][k] = tmp[k + 1] / fft_size;
  }
  fft_destroy_plan(plan);
}

bool summarize(int n) {
  cepstra(n);
  const double cutoff = quantile(energy, n, .95);
  int first = n, last = 0, voiced = 0, valid = 0;
  Stats level, voiced_level;
  for (int i = 0; i < n; ++i) {
    if (energy[i] <= cutoff - 3.8) continue;
    first = std::min(first, i);
    last = i;
    level.add(energy[i]);
    if (f0[i] <= 56. || f0[i] >= 460.) continue;
    voiced_level.add(energy[i]);
    log_hz[voiced++] = log(std::clamp(f0[i], 65., 390.) / 120.);
    if (ap[i][0] < .9) ++valid;
  }
  if (voiced < 6) return false;
  const double low = quantile(log_hz, voiced, .08),
               high = quantile(log_hz, voiced, .92);
  Stats pitch, noise[2], voiced_cep[40], fric[24], noisy_level;
  for (int i = 0; i < voiced; ++i) pitch.add(std::clamp(log_hz[i], low, high));
  for (int i = 0; i < n; ++i) {
    if (energy[i] <= cutoff - 3.8) continue;
    const bool periodic = f0[i] > 56. && f0[i] < 460.;
    if (periodic) {
      for (int j = 0; j < 40; ++j) voiced_cep[j].add(cep[i][j]);
      if (valid < 4 || ap[i][0] < .9) {
        noise[0].add(log(std::clamp(ap[i][192], .05, 1.)));
        noise[1].add(log(std::clamp(ap[i][384], .05, 1.)));
      }
    }
    if (!periodic || level.n - voiced < 4) {
      noisy_level.add(energy[i]);
      for (int j = 0; j < 24; ++j) fric[j].add(cep[i][j]);
    }
  }
  result[0] = pitch.mean();
  result[1] = pitch.sd();
  result[2] = double(voiced) / level.n;
  const double duration = std::max(.5, (last - first + 1) / 80.);
  result[3] = std::clamp(syllable_peaks(n, cutoff - 4.) / duration, 1., 9.);
  result[4] = noise[0].mean();
  result[5] = noise[1].mean();
  result[6] = level.sd();
  result[7] = voiced_level.mean() - noisy_level.mean();
  for (int j = 0; j < 40; ++j) result[8 + j] = voiced_cep[j].mean();
  for (int j = 0; j < 16; ++j) result[48 + j] = voiced_cep[j].sd();
  for (int j = 0; j < 24; ++j) result[64 + j] = fric[j].mean();
  return true;
}
}  // namespace

extern "C" float* input() { return pcm; }

extern "C" float* analyze(int samples) {
  if (samples < 2 * rate || samples > max_samples) return nullptr;
  double peak = 0, rms = 0;
  for (int i = 0; i < samples; ++i) {
    const double v = pcm[i];
    if (!std::isfinite(v) || fabs(v) > 4) return nullptr;
    peak = std::max(peak, fabs(v));
    rms += v * v;
  }
  if (rms < 1e-7 * samples) return nullptr;
  for (int i = 0; i < samples; ++i) x[i] = pcm[i] / peak;
  DioOption dio;
  InitializeDioOption(&dio);
  dio.channels_in_octave = 2.;
  dio.f0_floor = 57.;
  dio.f0_ceil = 450.;
  dio.frame_period = 12.5;
  dio.speed = 1;
  dio.allowed_range = .1;
  const int n = GetSamplesForDIO(rate, samples, dio.frame_period);
  if (n <= 0 || n > max_frames) return nullptr;
  for (int i = 0; i < n; ++i) {
    sp[i] = spectra[i];
    ap[i] = periodicity[i];
  }
  Dio(x, samples, rate, &dio, time_axis, rough);
  StoneMask(x, samples, rate, time_axis, rough, n, f0);
  CheapTrickOption spectrum;
  InitializeCheapTrickOption(rate, &spectrum);
  spectrum.q1 = -.15;
  spectrum.fft_size = fft_size;
  CheapTrick(x, samples, rate, time_axis, f0, n, &spectrum, sp);
  D4COption noise;
  InitializeD4COption(&noise);
  noise.threshold = .85;
  D4C(x, samples, rate, time_axis, f0, n, fft_size, &noise, ap);
  return summarize(n) ? result : nullptr;
}
