# Credits and provenance

**Caramel-2 by [Cloudy](https://cloudy.so)** · Copyright 2026 Cloudy Softwares Inc. · [original implementation](https://github.com/naklecha/caramel-2/tree/f44268ee688ffb1d857c65905e0e35a5e5dd30f8) · [checkpoint and tokenizer](https://huggingface.co/naklecha/caramel-2/tree/c9d3330b16626cbbf49339387c67386326aed792) · [Apache-2.0](LICENSE) · [required NOTICE](NOTICE).

The release contains a modified independent GGUF conversion with a mixed-precision layout, adjusted tokenizer, a parent AudioVAE, synthetic voice rows, a TTS template and an adapted residual fusion matrix. Retain the notice, license and Cloudy credit when redistributing the model or a derivative.

- [OpenBMB VoxCPM2](https://huggingface.co/openbmb/VoxCPM2/tree/7936080b41163874f38610f46f438e2c0757f9fd) is the Apache-2.0 parent architecture. The reference encoder and decoder use [hahihula's safetensors conversion of the AudioVAE](https://huggingface.co/hahihula/VoxCPM2-audiovae-safetensors/tree/59de0ef6fe3fe0e1fcc196e043aea6220cf458b9). See [source files and digests](sources.json).
- [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) supplies the unmodified [b13414 inference executables](https://github.com/ggml-org/llama.cpp/releases/tag/b13414). The layer mappings and transforms in [convert.py](convert.py) follow the upstream [MiniCPM](https://github.com/ggml-org/llama.cpp/blob/2d69dd657e5ef863759e435e42feed3bcbf01dff/conversion/minicpm.py), [VoxCPM](https://github.com/ggml-org/llama.cpp/blob/2d69dd657e5ef863759e435e42feed3bcbf01dff/conversion/voxcpm.py) and [Drama3](https://github.com/ggml-org/llama.cpp/blob/2d69dd657e5ef863759e435e42feed3bcbf01dff/conversion/drama3.py) converters. See [LICENSE.ggml](LICENSE.ggml). The launcher downloads the platform archive from the upstream release.
- The public demo uses [Geist](https://fontsource.org/fonts/geist) and [Caveat](https://fontsource.org/fonts/caveat) via Fontsource. Both ship under the SIL Open Font License. See [Geist terms](docs/fonts/OFL.txt) and [Caveat terms](docs/fonts/OFL-caveat.txt).
- [Whisper base.en](https://huggingface.co/Systran/faster-whisper-base.en) and [WeSpeaker ResNet34-LM](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models) were used to score the [listening experiment](bench/README.md). Neither model is included or needed for synthesis.

## Browser studio

[Caramel.html](web/README.md) packages the same quantized GGUFs with a WebAssembly speaker compiler and a TypeScript WebGPU runtime. The kernels, model structure and audio path were adapted from [Stanislav Khromov’s Apache-2.0 WebGPU port](https://github.com/khromov/caramel-2/tree/9bcd107931088d0be417b184c663a8b213ebb095/webgpu) via [Caramel Cast](https://github.com/infinityscroll/caramel-cast). The noise sampler follows Apple MLX. See the [browser credits](web/CREDITS.txt), [MLX license](web/LICENSE.mlx) and [font licenses](docs/fonts/OFL.txt). Both standalone HTML variants carry their notices inside the file under **About**.

## Synthetic voices

All reference clips were generated with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) using [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) and resampled to 16 kHz mono WAV. No personal recordings are included. The names identify presets.

| Input | Blend | Speed | Purpose |
| --- | --- | ---: | --- |
| [Ada](voices/ada.wav) | 72% af_bella + 28% af_nicole | 1.04 | Default preset |
| [Emil](voices/emil.wav) | 75% am_onyx + 25% am_adam | 0.98 | Preset |
| [Sage](voices/sage.wav) | 63% bf_emma + 37% bf_isabella | 1.00 | Preset |
| [Rory](voices/rory.wav) | 59% bm_george + 41% bm_lewis | 0.92 | Extra reference for scoring only |
| [Captain](voices/captain.wav) | 68% am_fenrir + 32% am_puck | 1.03 | Live input and one-voice bake demo |

The included reference WAVs are the inputs to [bake.py](bake.py). The playback examples are outputs of Caramel-2. On the website, the Captain comparison uses the [4.98-second source](voices/captain.wav) and a [new line](docs/audio/html-airport.wav) synthesized in Chrome after loading [the exported card](docs/Captain.png). The other three comparisons use prompt 02 of the [native preset run](bench/baked.json). The older Desktop demo uses the extracted native app. Both demo videos were recorded with a synthetic voice only. The speed labels apply to fitting the voice. The clips play in real time. The [complete listening set](https://infinityscroll.github.io/caramel-2-gguf/#bench) includes all failures.

Original project code is provided under [Apache-2.0](LICENSE). No affiliation with or endorsement by the upstream projects is implied.

## Voice.png and Voice.svg

The [WebGPU worker](web/live/worker.ts) packages the original GGUF values into compressed, independently verified parts. It shares the underlying browser studio kernels and receives explicit speaker rows. The Caramel-2, VoxCPM2, AudioVAE, llama.cpp, WebGPU and MLX credits above apply.

The Instant voices were separately trained for this project using synthetic speech from the two Kokoro blends in the table. They use a temporal convolution network, [WORLD speech analysis](https://github.com/mmorise/World) via [PyWORLD](https://github.com/JeremyCCHsu/Python-Wrapper-for-World-Vocoder) during training and a JavaScript waveform synthesizer at runtime. The code builds on [TinyVoice from Caramel Cast](https://github.com/infinityscroll/caramel-cast/tree/main/lab/voice/engine). The standalone turntable example uses an unmodified copy of TinyVoice. See the [student notice](web/lite/NOTICE), [TinyVoice notice](web/picture/tiny/NOTICE), [CMU dictionary license](web/lite/LICENSE.cmudict) and [training recipe](web/lite/training/README.md). The pronunciation data comes from Muhammed Nazeem's [tiny-voca](https://huggingface.co/n4ze3m/tiny-voca) and [Dizione](https://github.com/n4ze3m/dizione). Voice.svg uses a student of the F2 teacher.

The player uses [qr by Paul Miller](https://github.com/paulmillr/qr) under its [MIT license](web/player/LICENSE.qr). The character art is drawn procedurally in [art.ts](web/player/art.ts). The short screen captures show Chrome using synthetic voices, with audio from the corresponding exported WAVs. The PNG demo adds a cursor and drag indicator. See [all notices shipped with the site](docs/NOTICES.txt).

## Pocket

[Pocket](web/pocket/NOTICE) uses a shared speech model trained on synthetic speech from 44 Kokoro presets, 200 blends and the two anchor voices above. A [speaker profile](web/profile/) contains 88 acoustic measurements. The microphone path uses a [WORLD](https://github.com/mmorise/World) analyzer compiled to WebAssembly. See [WORLD licensing](web/profile/LICENSE.world) and [compiler notices](web/profile/LICENSE.wasm). The alternative input path estimates the measurements from Caramel-2 Q4_0 speaker prompts using a separate predictor trained on synthetic Kokoro speech. [Pocket.png](docs/cards/Pocket.png) uses a profile of the synthetic Captain recording. [The animated robot](web/player/robot.ts) is drawn from the checksum.

## Natural

The optional [Natural voices](web/natural/) use the English INT4 model, pronunciation data and ten speaker tables from [KittenML's KittenTTS 2 Nano](https://huggingface.co/KittenML/kitten-tts-2-nano). The browser executes the graph with [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) on CPU. The [source and packaging notes](web/natural/NOTICE) identify the original model, CMUdict, runtime, licenses and processing steps. Distributed Natural PNGs and standalone SVGs include notices. Otis.mp4 is an export from this engine. Pocket.mp4 uses the synthetic Pocket example.
