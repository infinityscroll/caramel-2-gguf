# Acoustic profiles for the compact CPU voice

A 16 kHz recording and an original Caramel voice PNG can both supply 88 acoustic measurements to a small speech renderer. The recording path measures them directly using WORLD. The PNG path estimates them from Caramel’s existing quantized prompt. Both run locally with no WebGPU requirement.

**This is a voice approximation.** Pitch and spectral shape transfer better than expression or identity. Tests use synthetic voices. Performance on personal recordings, other languages, accents and noisy rooms is unmeasured. Use voices with permission and treat exported voice data as sensitive.

## Browser interface

Import [profile.ts](profile.ts) in a worker. Provide the binary assets from the trusted application bundle. A card can supply speaker data only. Verify the original card’s dimensions, pixel encoding and checksum with [readCard](../card.ts) before passing its complete embeddings to `cardProfile`.

```ts
import { micProfile, cardProfile } from './profile'

const fromRecording = await micProfile(pcm16kMono, worldWasmArrayBuffer)
const fromPng = cardProfile(verifiedCard.embeddings, rowsBinArrayBuffer)
```

The functions have no network calls or runtime dependencies. `micProfile` accepts a finite mono `Float32Array` with 32,000–192,000 samples. The caller owns the input and controls its lifetime. Each call creates a new WASM instance and clears its working memory. A restrictive Content Security Policy needs to allow WebAssembly compilation in the worker. `cardProfile` accepts the complete `Uint8Array` of 15–77 Q4_0 rows, with 1,152 bytes per row. It ignores the first and last delimiter.

| Input | Application asset | Bytes |
| --- | --- | ---: |
| Recording | `world.wasm` | 100,855 |
| Original Caramel card | `rows.bin` | 187,816 |

The renderer, UI and any card printing code are separate. Both functions return `Float32Array(88)`. The uncompressed profile occupies 352 bytes in little-endian IEEE 754 form. A compact card codec can quantize those floats independently. Keep the version of that codec in the surrounding card format.

## Measurements

WORLD analyzes a peak-normalized recording every 12.5 ms with DIO, StoneMask, CheapTrick and D4C. Frequency limits for DIO are 57–450 Hz. The spectrum uses a 1,024-point FFT. A frame counts as speech when its log RMS exceeds the 95th percentile minus 3.8. The voiced subset must contain at least six frames. Indices below are zero-based and inclusive.

| Slots | Contents |
| --- | --- |
| 0–1 | Mean and standard deviation of natural log pitch relative to 120 Hz, winsorized at the 8th and 92nd percentiles |
| 2 | Voiced fraction among speech frames |
| 3 | Smoothed energy peaks per second |
| 4–5 | Mean log aperiodicity near 3 and 6 kHz |
| 6–7 | Log RMS variation and voiced versus unvoiced log RMS difference |
| 8–47 | Means of the first 40 nonzero-lag real cepstral coefficients on voiced frames |
| 48–63 | Standard deviations of voiced coefficients 1–16 |
| 64–87 | Means of unvoiced coefficients 1–24 |

The browser projection averages the dequantized 2,048-value prompt rows. A linear model estimates weighted spectral and pitch statistics plus three frame fractions used as denominators. It also estimates tempo, pitch spread, energy and spectral variation directly. [train.py](train.py) fits ridge regressions with a penalty of 0.08 times the average diagonal of the patch Gram matrix, or 2.0 for utterance-level targets. Each output vector is quantized to signed bytes, with an offset correction for rounding.

`rows.bin` uses little-endian fields in this order.

| Byte offset | Field |
| ---: | --- |
| 0 | ASCII `CAPR0001` |
| 8 | Two unsigned 32-bit integers, 2048 and 91 |
| 16 | 91 float32 biases followed by 91 float32 scales |
| 744 | 88 float32 lower bounds followed by 88 float32 upper bounds |
| 1,448 | 91 × 2048 signed byte weights in output-major order |

## What was checked

The training split has 880 clips from 44 synthetic presets and 20,607 acoustic rows. The evaluation split has four clips from each of ten other presets. The same four prompts occur in the training set. The ten preset names are fixed in `HELD` in [train.py](train.py). Their voices were excluded from fitting. Development comparisons used this split, so these numbers are diagnostic.

| Metric on 40 held-out clips | Result |
| --- | ---: |
| Mean absolute pitch error | 0.469 semitones |
| Median absolute pitch error | 0.389 semitones |
| Pitch R² | 0.988 |
| Voiced spectral means R² | 0.811 |
| Voiced fraction R² | 0.786 |
| Aperiodicity R² | 0.476 |
| Rhythm R² | 0.409 |
| Unvoiced spectral means R² | 0.341 |
| Energy variation and contrast R² | 0.258 |
| Pitch spread R² | 0.159 |
| Voiced spectral deviations R² | 0.134 |

Grouped R² is one minus the sum of squared errors divided by the sum of squared deviations from the per-channel test means. These scores measure acoustic features. Whether listeners recognize a generated speaker also depends on the downstream synthesizer.

[evaluate.py](evaluate.py) also compares each held-out **profile** with measured profiles for a different phrase. It cycles through prompts 1, 7, 10, 14 and back to 1. The score is weighted Euclidean distance, with per-channel scales derived from the training set. Among 54 candidate presets, 39 of 40 directly measured queries and 30 of 40 projected queries picked the correct preset. This compares feature vectors before any audio is generated. It cannot establish the fidelity of the synthesized voice.

In local comparisons, the TypeScript projector matched Python on all 80,960 values in the 920-clip fixture. The WASM extractor matched the PyWORLD float32 output on 81 synthetic test clips, including exact two- and twelve-second boundaries. [test.mjs](test.mjs) checks the two published reference WAVs, a real indexed Captain PNG, invalid inputs, the asset digests and an empty WASM import table.

## Rebuild and test

Run these commands in this directory using Node 22.18 or newer and Python 3.12. The tests read the repository’s synthetic `voices` and `docs` directories. Set `CARAMEL_ROOT` to the repository root if testing a separate checkout of this directory.

```sh
node --test test.mjs
shasum -a 256 -c SHA256SUMS
```

The optional training fixture [caramel-profile-features-v1.npz](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.4.0/caramel-profile-features-v1.npz) is a separate 25,560,888-byte download. It is never needed by the browser. The SHA-256 digest is `8b35f638fdfc98f5a933d6e04d8e51ddef545f8b33ddb5fe7731e3df6f79b9ae`. [train.py](train.py) checks it before loading. Use NumPy 2.2.6 for the reference build. A different numerical backend can produce small rounding changes.

```sh
python evaluate.py caramel-profile-features-v1.npz
python train.py caramel-profile-features-v1.npz rebuilt.bin
cmp rows.bin rebuilt.bin
```

The fixture contains the sorted synthetic clip IDs, patch counts, 21,663 Q4_0 rows without delimiters, float16 frame statistics, float32 profile targets and source WAV digests. It contains no raw audio, executable code or neural weights. It is derived from synthetic speech and includes reusable speaker data.

[build_world.py](build_world.py) uses Zig 0.14.1. It checks the PyWORLD 0.3.5 source distribution before compiling the bundled WORLD sources. Provide `--source pyworld-0.3.5.tar.gz` for an offline build, or let the script retrieve the pinned archive from PyPI.

```sh
python build_world.py --output rebuilt.wasm
cmp world.wasm rebuilt.wasm
```

For a new stochastic sample of the training data, install the repository’s `bake.py` dependencies along with ONNX Runtime, SoundFile, SciPy and PyWORLD. The first directory below must contain `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin`. The second must contain the v0.2 `mmproj-caramel-2-Q4_0.gguf`. The script verifies their SHA-256 digests. Use `--smoke` to generate one example for a toolchain check. Full regeneration uses CPU inference for 920 utterances.

```sh
python regenerate.py /path/to/kokoro /path/to/gguf fresh.npz
python train.py fresh.npz fresh.bin --regenerated
```

## Provenance and distribution

All 54 synthetic presets came from [Hexgrad’s Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) using [thewh1teagle’s model files](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1). The teacher ran at speed 1.0 using the style row indexed by phoneme-token count minus three. The original corpus used ONNX Runtime 1.32.0 on CPU with 24 kHz PCM16 output. Each of the 54 presets supplied prompts 1, 7, 10 and 14, followed by 16 additional scripts per training preset. The four matched prompts used double-precision resampling for their reference measurements. Other measurements used the encoder’s float32 input with short clips padded to two seconds.

[corpus.json.gz](corpus.json.gz) identifies the 708 exact token sequences, assignments and public-domain book editions with source hashes. The sequence source is the English pronunciation corpus used for the compact synthetic voices. [regenerate.py](regenerate.py) lists the pinned teacher and encoder artifacts. The published feature fixture used the NumPy encoder and a local MLX acceleration of the same equations. Fresh Kokoro noise and platform arithmetic can change newly generated rows. The fixed fixture preserves the original training values.

The prompt encoder follows [Caramel-2 by Cloudy](https://github.com/naklecha/caramel-2) and its VoxCPM2 parent. Retain [project credits](../../CREDITS.md), [NOTICE](../../NOTICE), the [Apache-2.0 license](../../LICENSE) and the additional notices in this directory. The compact projector is a new regression trained on synthetic prompt pairs.

The WASM binary includes the analysis code from [WORLD by Masanori Morise](https://github.com/mmorise/World), as packaged in [PyWORLD 0.3.5](https://pypi.org/project/pyworld/0.3.5/). The wrapper adds the bounded analysis entry point and compact statistics. Distribute the unmodified [WORLD BSD-3-Clause notice](LICENSE.world) and [WebAssembly runtime notices](LICENSE.wasm) with the application. The original WORLD implementation files are obtained at build time.
