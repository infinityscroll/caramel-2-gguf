# Caramel-2 for llama.cpp

**Five seconds of speech in. An offline voice app out.** Record a line in your browser. It builds a private copy of Caramel-2 Desktop that speaks in that voice. Take just the two GGUF files and stock `llama-tts` or `llama-server` can use it too.

[**Build a voice →**](https://infinityscroll.github.io/caramel-2-gguf/make.html) · [Watch the 26-second demo](https://infinityscroll.github.io/caramel-2-gguf/#demo) · [Download Desktop](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip) · [Compare 300 clips](https://infinityscroll.github.io/caramel-2-gguf/#bench)

[![Listen to the Captain recording and a new line spoken by stock llama.cpp](docs/cover.png)](https://infinityscroll.github.io/caramel-2-gguf/)

> **[Hear the recording and the exported app →](https://infinityscroll.github.io/caramel-2-gguf/audio/browser-before-after.wav)**<br>
> **In** · “Good evening, this is your captain speaking. We've just reached cruising altitude.”<br>
> **Out** · “We will be landing in San Francisco in about ten minutes.”

The [synthetic recording](voices/captain.wav) is 4.98 seconds long. Chrome ran the compiler offline. The [new line](docs/audio/browser-airport.wav) came from the extracted app with no WAV or reference encoder in its folder. [See how it works](builder/README.md).

This independent port of [Caramel-2 by Cloudy](https://github.com/naklecha/caramel-2) uses the VoxCPM2 speech path in [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/b13414/docs/multimodal/tts.md#voxcpm2). It supports English speech, three starter voices, 48 kHz streaming and a local OpenAI-compatible speech API. The full pair is **957 MB**. The one-voice pair is **756 MB**.

## Start talking

**[Download Caramel-2 Desktop · 989 MB](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip)** · [SHA-256](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip.sha256) · [Platform test audio](bench/platforms.md)

Extract the ZIP fully. Keep the original ZIP if you want to build a voice. It includes the editor, the voice builder, both models and official llama.cpp speech binaries. You can use it offline, including the first launch. No account, Python or GPU required.

| Computer | Start the editor |
| --- | --- |
| Windows x64 or ARM64 | Double-click `Caramel.cmd` |
| Mac with Apple Silicon | Double-click `Caramel.command` |
| Ubuntu x64 or ARM64 | Run `sh Caramel.command` from the extracted folder |

The editor opens at [127.0.0.1:8172](http://127.0.0.1:8172/). Keep the terminal open. Type a line, pick a voice and press **Speak**. Use **Save WAV** to keep the result. You can also open a text file or choose **Use a WAV** for a new voice. The launchers are unsigned. If a managed device blocks them, keep its protections in place and use an approved runtime. [Package details](desktop/README.md)

### Make a private copy in the browser

1. Open the [voice builder](https://infinityscroll.github.io/caramel-2-gguf/make.html), or open `editor/make.html` in the extracted folder. You can disconnect now.
2. Record 2–12 seconds of clear speech, open an audio file or choose **Try the Captain sample**.
3. Select the original Desktop ZIP. Click **Build my ZIP**. Save and extract the result in a new folder. Stop any running Caramel server and start your new copy using the same launcher.

The builder encodes the recording in WebAssembly, embeds the speaker as a named preset and fits a correction inside the audio model. It makes **no uploads**. Your export contains one fixed voice and all five runtimes in approximately 836 MB. Anyone with the files can reproduce the speaker. Use voices with permission and keep the ZIP private.

Already have the v0.1.0 ZIP? Keep it. [Download just the HTML](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-Voice-Builder.html). Use a recent desktop browser with several GB of memory available. [Source and verification](builder/README.md) · [60 browser-built samples](bench/personal.md)

### Or run one command

With [uv](https://docs.astral.sh/uv/getting-started/installation/) installed, run this in an empty folder. It's the same command in PowerShell and a Unix shell.

```sh
uv run https://raw.githubusercontent.com/infinityscroll/caramel-2-gguf/v0.1.0/caramel.py --studio
```

Or [download caramel.py](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel.py), [inspect it](caramel.py) and run `python caramel.py --studio` with Python 3.12+. The standard-library launcher fetches one [official llama.cpp archive](runtimes.json) and the [two models](weights.json) into `./caramel-models`, checks their SHA-256 hashes, starts a loopback server and opens [the local editor](http://127.0.0.1:8080/). Budget about 1 GB for the first download. Pick **Ada**, **Emil**, **Sage** or a short WAV you have permission to use. Press **Speak**. Save the result, or load a text file for section-by-section narration.

[![Local Caramel-2 editor after generating a line of speech](docs/studio.png)](https://infinityscroll.github.io/caramel-2-gguf/#run)

The editor and speech server run on your computer. Leave the terminal open and use Ctrl+C to stop. The [listening page](https://infinityscroll.github.io/caramel-2-gguf/) plays published examples. The separate browser tool compiles a voice locally. The native app generates the audio.

### Prefer a terminal?

From the setup folder, run the downloaded script with any of these commands.

```sh
python caramel.py --offline "The train leaves in ten minutes."
python caramel.py --offline --voice sage "Would you like the directions on your phone?" -o directions.wav
python caramel.py --offline --reference my-voice.wav "I saved you a seat by the window." -o seat.wav
python caramel.py --offline --serve --port 8080
```

The last command serves the API and editor without opening a browser. For a fully extracted desktop ZIP you can also point `--model-dir` at its `models` folder and `--bin-dir` at your architecture under `runtime`. `--cpu` disables GPU offload. `--bin-dir PATH` uses your own extracted llama.cpp build. `--cache DIR` changes the download location. Run `python caramel.py --help` for the full list. The first example writes `speech.wav` and picks a new filename on repeat.

### Already have llama.cpp?

Use the official [b13414 binaries](https://github.com/ggml-org/llama.cpp/releases/tag/b13414) or a compatible build with VoxCPM2 TTS. This one command downloads both models into llama.cpp's cache and writes a 48 kHz WAV.

```sh
llama-tts -mu https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel-2-Q4_0.gguf -mmu https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/mmproj-caramel-2-Q4_0.gguf --tts-voice ada -p "The train leaves in ten minutes." --seed 42 -o hello.wav
```

After the first download, add `--offline` to run from the cache. The URL form trusts the release downloads. To check the files against pinned digests, use the launcher or download the [backbone](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel-2-Q4_0.gguf) and [audio model](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/mmproj-caramel-2-Q4_0.gguf) to the same directory. Verify [both hashes](weights.json). **Both files are required.** No launcher is involved here.

```sh
llama-tts -m caramel-2-Q4_0.gguf -mm mmproj-caramel-2-Q4_0.gguf --tts-voice emil -p "I saved you a seat by the window." --seed 42 -o hello.wav
```

In PowerShell, use `.\llama-tts.exe` if you run from the extracted folder. In a Unix shell use `./llama-tts` if it isn't on PATH. Keep the libraries alongside the executable. See the [platform notes](docs/platforms.md).

## Put your own voice inside the model

The command-line compiler can package up to four speakers in the same model and optionally retain live reference support.

Use 2–12 seconds of clean speech from **one consenting speaker**. The compiler runs locally on CPU. No transcript or training dataset is required. This example makes a smaller, fixed-voice model.

```sh
uv run https://raw.githubusercontent.com/infinityscroll/caramel-2-gguf/v0.1.0/bake.py --voice pilot=pilot.wav --slim -o mine
```

In the same folder, run the editor against the new model.

```sh
uv run https://raw.githubusercontent.com/infinityscroll/caramel-2-gguf/v0.1.0/caramel.py --model-dir mine --studio
```

Or call llama.cpp directly. Neither command needs `pilot.wav` again.

```sh
llama-tts -m mine/caramel-2-Q4_0.gguf -mm mine/mmproj-caramel-2-Q4_0.gguf --tts-voice pilot -p "Please look out the window. We are flying over the mountains." -o mountains.wav
```

- Repeat `--voice name=file.wav` for up to four voices. The first is the default. A bake replaces the preset list.
- Omit `--slim` to keep live reference support and the ability to bake a new list later. A slim export saves about 201 MB and can only use its compiled voices.
- The compiler shares the launcher's model cache. With [bake.py](bake.py) saved locally and its dependencies installed, `--offline` requires cached weights. Use `-m FILE -mm FILE` to start from a local full pair.
- The output directory must be new. **Keep each pair together and private.** A baked pair contains voice features that can reproduce a speaker. Get explicit permission before sharing it. Retain the [license](LICENSE), [NOTICE](NOTICE) and the credit to [Cloudy](https://cloudy.so) when redistributing.

[Reproduce the pilot demo or build from the original checkpoint →](docs/method.md)

## Give an existing app a local speech API

The desktop ZIP already serves this API on **port 8172**. Replace 8080 below with 8172 if you opened the ZIP. For port 8080, start `python caramel.py --serve` or start the unmodified server yourself.

```sh
llama-server -m caramel-2-Q4_0.gguf -mm mmproj-caramel-2-Q4_0.gguf --host 127.0.0.1 --port 8080 --cors-origins localhost -np 1 -c 2048 -a caramel-2
```

From another terminal, request a WAV.

```sh
curl -fsS http://127.0.0.1:8080/v1/audio/speech \
  -H 'Content-Type: application/json' \
  -d '{"model":"caramel-2","voice":"emil","input":"I saved you a seat by the window.","response_format":"wav","seed":42}' \
  -o seat.wav
```

For live audio use `"response_format":"pcm","stream_format":"audio"`. Read signed little-endian **48 kHz mono PCM16**. This is the OpenAI speech request shape with llama.cpp's [format and voice limitations](https://github.com/ggml-org/llama.cpp/blob/b13414/tools/server/README.md#post-v1audiospeech-openai-compatible-speech-api). [More examples, including PowerShell and live references](docs/platforms.md#speech-api).

## What does it cost?

One warmed Apple M5 running the released GGUFs with llama.cpp b13414 and Metal. Each row is the same 20 short English prompts × 3 synthetic voices, one take each.

| Conditioning | Flow steps | Median first 4 KiB of PCM | Audio / wall time | Whisper edits / 546 words |
| --- | ---: | ---: | ---: | ---: |
| Attach the same WAV on every call | 10 | 727 ms | 1.02× | 16 |
| **Named preset** | **10** | **291 ms** | **1.23×** | **18** |
| Named preset, fast | 5 | 190 ms | 2.00× | 25 |

This measures a local HTTP stream after warmup. It excludes downloading, loading and speaker playback. CPU-only synthesis can be slower than real time. A few clips start with an extra word or mispronounce the opening. [Hear a miss](docs/audio/miss.wav) on “A few stars were visible through a gap in the clouds.” Automatic transcripts also make mistakes. [All timings, transcripts, scores and reproduction steps](bench/README.md).

## How the compiler works

A regular Caramel-2 conversion expects reference audio. `bake.py` encodes a recording into 160 ms patches, stores them as extra token embeddings and makes `voice` select them through the GGUF's TTS template. Text tokens take a different path through the residual model. A constrained least-squares correction approximates the missing audio signal while protecting the subspace used by generated frames. No llama.cpp patch or training loop. [Derivation, implementation and limitations](docs/method.md).

**[Hear what the compiler changes](https://infinityscroll.github.io/caramel-2-gguf/#control)**. With only the voice embeddings, a speaker model picked the intended reference on 15/60 clips. With the correction, it picked 55/60. Whisper counted 12 versus 18 word edits. These are comparisons among four synthetic references. [Control experiment and raw audio](bench/control.md).

The [browser experiment](bench/personal.md) used a separate one-voice export for each speaker. WeSpeaker chose the intended voice on 60/60 clips and Whisper counted seven edits in 546 words. These are machine scores on three synthetic voices. Try your own voice and listen for changes in tone or pronunciation.

### Things worth knowing

- Only the supplied short English lines were evaluated. Voices can drift. Review the take before using it. Five flow steps are faster and less reliable. Check pronunciations of names, numbers and abbreviations.
- For a **live recording** with plain llama.cpp, use **both** `--tts-voice reference` **and** `--tts-speaker-file my-voice.wav` on the full model. The launcher handles both flags. Never pass an external WAV to a slim pair.
- The preset names live in the TTS template. Upstream may log a missing-reference warning or report an empty voice list. The raw CLI/server maps an unknown name to the first preset. The launcher rejects unknown names. Avoid `raw_prompt`, which bypasses the template.
- No general support for pitch, exact pause duration, style controls or other languages is claimed. Target a recent llama.cpp speech build. Other GGUF readers may only implement text inference.

## Credit

[Caramel-2](https://github.com/naklecha/caramel-2) by [Cloudy](https://cloudy.so), copyright 2026 Cloudy Softwares Inc., distilled from [VoxCPM2 by OpenBMB](https://github.com/OpenBMB/VoxCPM). This independent GGUF conversion and voice compiler use the [llama.cpp speech runtime](https://github.com/ggml-org/llama.cpp/blob/b13414/docs/multimodal/tts.md). [Apache-2.0](LICENSE) · [Required notice](NOTICE) · [Third-party credits and synthetic sample provenance](CREDITS.md).
