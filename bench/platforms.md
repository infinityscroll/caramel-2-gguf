# Five native speech checks

## Desktop 0.2.0 and its personal export

Each [GitHub runner](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50075181944) downloaded the published ZIP, checked its SHA-256, extracted it with native tools and launched the offline app. It generated a preset line and a live reference line on CPU. Node 24 then ran the same WebAssembly compiler as the browser to generate a one-voice ZIP. We checked this new app and used its launcher to speak **“We will be landing in San Francisco in about ten minutes.”** These are the exported apps' actual WAVs.

| System | Personal voice |
| --- | ---: |
| Windows Server x64 | [3.84 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-x64-personal.wav) |
| Windows 11 ARM64 | [3.84 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-arm64-personal.wav) |
| Apple Silicon | [3.84 s](https://infinityscroll.github.io/caramel-2-gguf/systems/macos-arm64-personal.wav) |
| Ubuntu 24.04 x64 | [2.88 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-x64-personal.wav) |
| Ubuntu 24.04 ARM64 | [2.88 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-arm64-personal.wav) |

[All 15 checksums, durations and Whisper transcripts](desktop.json). The readback recovered all the words after normalizing punctuation and the number ten. Both Ubuntu exports spoke faster. The waveform hashes differ across all five systems. CI suppresses automatic browser opening. It cannot check consumer download warnings, system permission dialogs or individual microphones.

## Original GGUFs with the upstream CLI and server

[GitHub Actions run 50059202673](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50059202673) downloaded the pinned b13414 archive and the two public GGUFs on each runner. All five jobs verified the downloads, generated a WAV with the offline launcher, served the local editor and sent two speech requests to the stock server with GPU offload disabled. The following links play the actual output files. The [JSON record](platforms.json) includes each environment, duration, RMS, SHA-256 and automatic transcript.

| Runner | Ada · CLI | Emil · API | Live WAV · API |
| --- | ---: | ---: | ---: |
| Windows Server x64 | [2.08 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-x64-cli.wav) | [1.92 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-x64-server.wav) | [2.88 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-x64-reference.wav) |
| Windows 11 ARM64 | [2.08 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-arm64-cli.wav) | [1.92 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-arm64-server.wav) | [2.88 s](https://infinityscroll.github.io/caramel-2-gguf/systems/win-cpu-arm64-reference.wav) |
| Ubuntu 24.04 x64 | [2.40 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-x64-cli.wav) | [2.08 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-x64-server.wav) | [2.72 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-x64-reference.wav) |
| Ubuntu 24.04 ARM64 | [2.40 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-arm64-cli.wav) | [2.08 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-arm64-server.wav) | [2.72 s](https://infinityscroll.github.io/caramel-2-gguf/systems/ubuntu-arm64-reference.wav) |
| macOS 15 ARM64 | [1.92 s](https://infinityscroll.github.io/caramel-2-gguf/systems/macos-arm64-cli.wav) | [1.92 s](https://infinityscroll.github.io/caramel-2-gguf/systems/macos-arm64-server.wav) | [2.72 s](https://infinityscroll.github.io/caramel-2-gguf/systems/macos-arm64-reference.wav) |

The numbers are **clip lengths**. None measure generation speed. The jobs ran [tools/smoke.py](../tools/smoke.py) at the [release revision](https://github.com/infinityscroll/caramel-2-gguf/tree/v0.1.0). They used seed 42 and three fixed prompts.

1. Default preset Ada reads “The train leaves in ten minutes.”
2. Named preset Emil reads “I saved you a seat by the window.”
3. The [synthetic Captain recording](../voices/captain.wav) conditions “Please look out the window. We are flying over the mountains.”

All 15 returned finite, non-silent 48 kHz mono audio. After downloading the artifacts, we ran Whisper base.en in INT8 on CPU with beam size 4. It returned the intended words for all 15 once punctuation and the spelling of ten are normalized. On the two Ubuntu live-reference clips, the start of “please” sounds clipped. The same seed across systems produces different waveforms. These small compatibility checks do not establish voice similarity or an error rate for typical use.

To repeat one test locally, use Python 3.12+ and select a platform from [runtimes.json](../runtimes.json). Run in a fresh folder or choose new `--work` and `--output` paths.

```sh
python tools/smoke.py --runtime ubuntu-x64 --work build/runtime --output build/proof
```
