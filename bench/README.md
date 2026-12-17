# What the named voice buys you

[Listen to the full gallery](https://infinityscroll.github.io/caramel-2-gguf/#bench) · [Download the original 180 WAVs and scores](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel-180.zip)

The gallery has **420 takes**. It includes [120 WebGPU takes](html.md) plus 300 native results. The 300 include the original 180 and two additional tests. [Speaker correction](control.md) contributes 60 uncorrected takes, and [browser exports](personal.md) contribute another 60. [Download the 300 native WAVs and scores](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-300.zip).

**Median time to the first 4,096 bytes dropped from 727 to 291 ms** when a short recording traveled inside the weights. Both runs used the same quantized pair, words, speakers, seeds, ten flow steps and the same running server. Automatic readback found a small cost in word accuracy and speaker matching on these examples.

| Mode | Clips | Audio | Wall | Audio / wall | First PCM | Edits | Lines with edits | Closest speaker | Median cosine |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Live WAV, 10 steps](reference.json) | 60 | 165.12 s | 162.593 s | 1.016× | 726.56 ms | 16/546 | 9/60 | 57/60 | 0.4935 |
| [Preset, 10 steps](baked.json) | 60 | 164.48 s | 133.957 s | 1.228× | 290.88 ms | 18/546 | 9/60 | 55/60 | 0.4949 |
| [Preset, 5 steps](fast.json) | 60 | 172.00 s | 85.805 s | 2.005× | 190.13 ms | 25/546 | 14/60 | 58/60 | 0.4567 |

A [separate control](control.md) switches off the compiler's fusion correction and keeps the same speaker token rows. This helps distinguish voice preservation from word accuracy.

## Method

Apple M5, 24 GB, macOS 26.6.2 arm64, unmodified [llama.cpp b13414](https://github.com/ggml-org/llama.cpp/releases/tag/b13414), Metal, five CPU threads, context 2,048, one slot. [Twenty short English texts](lines.txt), three synthetic references, one take per combination. The 48 calibration sentences in the compiler exclude these prompts. Voices were selected during development. No human listening panel, real-person speaker study or randomized interleaving was conducted.

The full pair contains a corrected fusion matrix in all three modes. The live run sends `voice=reference` and the original 16 kHz reference as base64 each time. The preset runs send only the voice name. For each mode [run.py](run.py) sends one unmeasured warmup, then performs the same 60 serial requests using a new loopback connection per line. We ran the ten-step presets first, then live references, then five-step presets on a restarted server. Guidance scale was 2. The prompt's zero-based index `i` gives seed `13579 + 1097 * i` for all speakers. Each JSON contains per-clip request times, duration, transcript and reference similarities.

The clock starts immediately before the HTTP request and includes connection setup, body transfer and server processing. It excludes JSON/base64 preparation, weight loading, disk output, playback and client buffering. First PCM means the median time to read 4,096 bytes of streamed 48 kHz mono PCM16, about 42.7 ms of samples. Wall time sums complete requests. Audio / wall can reward a drawn-out syllable. In particular, the fast Sage take of prompt 18 lasts 9.12 seconds.

[score.py](score.py) runs Whisper base.en on CPU in INT8 with beam 3. Word edits use Levenshtein distance after lowercasing, stripping punctuation and normalizing digits 0–10. A dropped word and an ASR error both count. For example, “seven to five” transcribed as “7-5” costs an edit. WeSpeaker ResNet34-LM compares each clip to the intended reference and three others including a fourth unused voice, Rory. Closest speaker counts correct top cosine matches among those four references. It cannot establish identity or naturalness.

## Reproduce

Start the official binary with [the published pair](../weights.json). Adjust paths as needed. Keep the server idle apart from the benchmark.

```sh
llama-server -m caramel-2-Q4_0.gguf -mm mmproj-caramel-2-Q4_0.gguf \
  --host 127.0.0.1 --port 8080 -np 1 -c 2048 -a caramel-2 -t 5 --cors-origins localhost
```

From the repository root in another terminal, run the following. Each destination must be new.

```sh
python bench/run.py --mode baked build/baked
python bench/run.py --mode reference build/reference
python bench/run.py --mode baked --steps 5 build/fast
```

For scoring, use a separate Python 3.12 environment with [bench/requirements.txt](requirements.txt). Place [Whisper base.en](https://huggingface.co/Systran/faster-whisper-base.en/tree/3d3d5dee26484f91867d81cb899cfcf72b96be6c) under `models/asr` (config.json, tokenizer.json, vocabulary.txt, model.bin) and [WeSpeaker](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx) at `models/we.onnx`. The scorer checks the latter's SHA-256 before loading it.

```sh
python -m pip install -r bench/requirements.txt
python bench/score.py --whisper models/asr --wespeaker models/we.onnx build/baked build/reference build/fast
python bench/pack.py build --site build/listen --zip build/recordings.zip
```

The final command uses FFmpeg with libmp3lame to write 80 kb/s web previews. The ZIP contains the unmodified WAVs and score files. To inspect the published data without running a model, unzip the release archive and compare its reports with the three JSON files here.

## Platform checks

[Listen to the 15 CPU outputs and inspect the runner results](platforms.md). All five platforms passed.

[The release workflow](../.github/workflows/release.yml) uses official archives and the same two public files. [smoke.py](../tools/smoke.py) verifies SHA-256, disables GPU offload, renders one WAV through `llama-tts`, serves the editor and requests both a named preset and live reference through `llama-server`. It checks rate, duration and signal energy. These checks alone cannot tell whether words sound right. The workflow attaches the generated audio for inspection.
