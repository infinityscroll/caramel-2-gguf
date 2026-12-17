# Running Caramel-2 locally

[Use the one-command launcher](../README.md#start-talking), or extract an official build and call `llama-tts` / `llama-server` with both GGUFs. The launcher pins [b13414](https://github.com/ggml-org/llama.cpp/releases/tag/b13414). The upstream [VoxCPM2 speech path](https://github.com/ggml-org/llama.cpp/blob/b13414/docs/multimodal/tts.md#voxcpm2) and a working TTS chat template are required.

| Machine | Upstream archive | Notes |
| --- | --- | --- |
| Apple Silicon | [macOS arm64](https://github.com/ggml-org/llama.cpp/releases/download/b13414/llama-b13414-bin-macos-arm64.tar.gz) | Metal by default. Use `--cpu` in the launcher if needed. |
| Windows x64 | [CPU x64](https://github.com/ggml-org/llama.cpp/releases/download/b13414/llama-b13414-bin-win-cpu-x64.zip) | Keep all DLLs in the same folder. |
| Windows ARM64 | [CPU ARM64](https://github.com/ggml-org/llama.cpp/releases/download/b13414/llama-b13414-bin-win-cpu-arm64.zip) | Target a recent Windows 11 ARM device. Older ARM CPUs may lack instructions. |
| Linux x64 | [Ubuntu x64](https://github.com/ggml-org/llama.cpp/releases/download/b13414/llama-b13414-bin-ubuntu-x64.tar.gz) | Target a recent Ubuntu system with glibc, OpenSSL 3, libgomp and libstdc++. |
| Linux ARM64 | [Ubuntu ARM64](https://github.com/ggml-org/llama.cpp/releases/download/b13414/llama-b13414-bin-ubuntu-arm64.tar.gz) | Use Ubuntu 24.04 or a compatible system. |

[All 15 CPU clips](../bench/platforms.md) are available to play. See the [actual CI runs](https://github.com/infinityscroll/caramel-2-gguf/actions/workflows/release.yml) for individual runner results. The Apple measurements do not predict CPU performance on other machines. The [browser voice compiler](../builder/README.md) uses WebAssembly to build GGUFs. Speech generation runs in the native app. The public listening demo plays precomputed clips. No Android or iOS inference runtime is included.

## Offline setup

Download [caramel.py](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel.py) and run `python caramel.py --studio` in a writable folder with Python 3.12 or later. macOS and Linux may call it `python3`. On Windows try `py -3.12`. If you use the [uv](https://docs.astral.sh/uv/) command from the README, save a local copy of the script before going offline.

The launcher checks [archive hashes](../runtimes.json) and [weight hashes](../weights.json). Keep the script, Python and `caramel-models` folder together. Use `python caramel.py --offline --studio` to run offline. No packages are installed into your Python environment. The launcher's `--offline` switch covers downloads made by the script. A remote script URL still needs a network connection.

The local editor works on loopback only. The launcher serves the editor from its own temporary directory. Recordings and models are outside that web root. The page sends the text and optional reference to the local process. It holds the last five takes in memory until the tab is closed. Save any you want to keep. For long input it splits lines into sections of up to 150 characters and inserts 150 ms between them. Each section starts a new generation. There can be changes in pronunciation and cadence between sections. Use short lines for important takes.

## Speech API

`python caramel.py --serve` gives you the editor at `http://127.0.0.1:8080/` and [llama.cpp's API](https://github.com/ggml-org/llama.cpp/blob/b13414/tools/server/README.md#post-v1audiospeech-openai-compatible-speech-api). `--studio` also opens a browser. Use `--port 8090` if the default port is busy. These examples assume no API key on a trusted, single-user machine. Keep it bound to loopback. The local editor assumes an unauthenticated server. For a private API with authentication, use the upstream server and configure its API key separately.

### PowerShell

```powershell
$body = @{
  model = "caramel-2"
  voice = "emil"
  input = "I saved you a seat by the window."
  response_format = "wav"
  seed = 42
} | ConvertTo-Json
Invoke-WebRequest -Uri "http://127.0.0.1:8080/v1/audio/speech" -Method Post -ContentType "application/json" -Body $body -OutFile "seat.wav"
```

### Live recording with curl

Use the full export. The template cannot see whether an external recording was given to the server. `voice=reference` disables the preset prefix. To supply a file to `llama-tts` directly use `--tts-voice reference --tts-speaker-file my-voice.wav`.

```sh
curl -fsS http://127.0.0.1:8080/tts \
  -F 'voice=reference' -F 'speaker_ref=@voices/captain.wav' \
  -F 'input=Please look out the window. We are flying over the mountains.' \
  -F 'seed=42' -o captain.wav
```

The JSON equivalent for `/v1/audio/speech` sets `"voice":"reference"` and `"speaker_ref_b64"` to the base64 string of the complete WAV bytes. The three preset names are `ada`, `emil` and `sage`. A bare upstream server's `/props` voice list does not enumerate template-based voices.

### Stream to a player

Install FFmpeg with ffplay first. The server emits signed little-endian PCM16 mono at 48 kHz. The following makes the five-step speed tradeoff used in the [benchmark](../bench/README.md). Change `flow_steps` to 10 for the default.

```sh
curl -fsSN http://127.0.0.1:8080/v1/audio/speech \
  -H 'Content-Type: application/json' \
  -d '{"model":"caramel-2","voice":"sage","input":"Your coffee is getting cold.","response_format":"pcm","stream_format":"audio","flow_steps":5}' \
  | ffplay -autoexit -nodisp -f s16le -ar 48000 -ch_layout mono -i -
```

### Troubleshooting

- **Missing executable or library.** Use `--bin-dir` with the directory that contains both executables and the matching shared libraries. On Windows, if MSVCP140.dll or VCRUNTIME140.dll is missing, install the appropriate [Microsoft VC++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist?view=msvc-170).
- **Cannot execute the temporary binary.** Some systems disallow execution under a temporary directory. Use an approved local llama.cpp installation and `--bin-dir`. Keep platform security checks enabled.
- **Download interrupted.** Retry in the same working directory. If a final file has the wrong checksum, the launcher refuses to overwrite it. Choose a fresh `--cache` or inspect the files before retrying.
- **Missing-reference warning.** For the raw CLI or server the preset is carried in the prompt. A generic warning about a missing speaker recording is expected for named presets. On a live recording always pair the waveform and the `reference` selector. Keep the matching GGUF files together.
- **Wrong request format.** Choose `wav` or `pcm`. This endpoint does not return MP3. The standard editor and [benchmark client](../bench/run.py) show the exact streaming request.
- **No sound or odd speech.** Check that the waveform downloads correctly. The speaker player can underrun if the CPU is slower than real time. Save the complete WAV. Try a different seed or shorter English sentences if the model stumbles.
