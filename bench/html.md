# Caramel.html in desktop Chrome

[Hear every take](https://infinityscroll.github.io/caramel-2-gguf/#bench) · [Download the 120 original WAVs and score files](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.3.0/Caramel-120.zip) · [Run it locally](../web/README.md)

The default Fast setting generated 172.8 seconds of audio in 111.75 seconds. It had fewer automatic word edits on this sample. Ten steps had one additional match in a four-way speaker check. Neither measurement establishes naturalness.

| WebGPU path | First PCM | Audio / compute | Audio | Compute | Word edits | Lines with edits | Closest voice |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Fast, six evaluations](html-fast.json) | 141.75 ms | 1.55× | 172.80 s | 111.747 s | 11/546 | 7/60 | 56/60 |
| [Ten steps](html-detail.json) | 178.65 ms | 1.15× | 175.68 s | 152.264 s | 29/546 | 14/60 | 57/60 |

Listen to [Ada, line 19](../docs/samples/html-fast/19-ada.mp3) and compare [Sage, line 10, Fast](../docs/samples/html-fast/10-sage.mp3) with [the same line at ten steps](../docs/samples/html-detail/10-sage.mp3). Short prompts, names and numbers can fail. Whisper can also be wrong. It treats “seven to five” transcribed as “7-5” as an edit.

## What the times cover

Chrome 159.0.8154.59 in headless mode on one Apple M5, 24 GB, macOS 26.6.2 arm64. [bench.mjs](../web/bench.mjs) opens the **actual local HTML** offline and runs the UI. It fixes the seed and observes the worker’s timestamps. For each mode it runs one excluded warmup and the same set of 20 short English prompts × three built-in synthetic voices. Fast ran first. The 120 WAVs reproduced the development run with identical bytes on the same device.

- The worker starts its clock before speaker selection and tokenization. First PCM is the median time until the first 7,680 float32 samples can be read on CPU. That is 160 ms of audio at 48 kHz.
- Compute time ends after the full take is mastered. It excludes opening the file, initial model upload, saving to disk and speaker playback. The live player waits for three patches to decide whether to stream or wait for the complete take. These are **not times to audible sound**.
- The [native measurements](README.md) time the first 4,096 bytes of a loopback connection. Avoid ranking the two runtimes by these different latency measures. Speed can vary substantially with hardware and system load.
- [Whisper and WeSpeaker](README.md#method) use the same scoring procedure and four synthetic references as the native experiments. Median cosine was 0.4745 for Fast and 0.4480 for ten steps. The test covers the three presets. The [PNG test](../web/README.md#verify-the-round-trip) separately checks a custom synthetic voice. There was no human study.

## What failed during development

The early player applied the fitted GGUF fusion matrix to the built-in presets, treating prompt rows as ordinary token embeddings. It had [15 word edits in Fast](experiments/fitted-fast.json) and [118 in ten-step mode](experiments/fitted-detail.json). One [distorted 3.52-second take](../docs/audio/stumble.wav) produced 105 of those edits because the recognizer repeated a phrase long beyond what is audible. Including the outlier, 9 of 60 ten-step lines had edits in that earlier version. The final version has more affected lines in that mode. Raw edit totals hide that distinction.

Adding an extra beginning-of-sentence token also caused a run to miss its stopping point at line 10 with Sage. We abandoned that variant. In the final player the built-in presets use explicit reference rows and the original projection. For the problematic case, [hear the replacement](../docs/samples/html-detail/16-emil.mp3). Custom voices still use the calibrated weights so the full studio and the one-voice export share the same speaker path.

These prompts were used during development. Their scores describe these files and are not an independent test of generalization.

## Repeat

Install the [browser tools](../web/README.md#rebuild-from-source), use local Chrome with WebGPU and put the release HTML in `build/`. Install the [scorer dependencies and local weights](README.md#reproduce) for the second command.

```sh
node web/bench.mjs build/Caramel.html build/listen
python bench/score.py --whisper models/asr --wespeaker models/we.onnx build/listen/html-fast build/listen/html-detail
python bench/pack.py build/listen --html-only --zip build/Caramel-120.zip
```

To regenerate the full gallery, place all seven scored mode folders under the same root, then use `python bench/pack.py build/listen --all --site docs` with FFmpeg available.
