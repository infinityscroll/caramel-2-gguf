# What comes out of a browser-built app?

[Listen to every take](https://infinityscroll.github.io/caramel-2-gguf/#bench) · [Read the machine scores](personal.json) · [Download all five groups of raw WAVs](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-300.zip)

We generated three separate one-speaker ZIPs on an Apple M5 using the browser compiler. Each browser read one of the synthetic reference WAVs with networking disabled after page load. We extracted each export, verified all 106 checksums, checked that the voice picker had one preset and confirmed the live encoder and original WAV were absent. The stock macOS ARM64 `llama-server` from each **export** synthesized all 20 lines. Every line used the same prompt and seed as the main comparison.

| Browser used to build the app | Recording | Nearest reference | Median similarity | Whisper edits |
| --- | --- | ---: | ---: | ---: |
| Playwright Firefox | [Ada](../voices/ada.wav) | 20/20 | 0.4875 | 4/182 |
| Chrome | [Emil](../voices/emil.wav) | 20/20 | 0.5718 | 1/182 |
| Playwright WebKit | [Sage](../voices/sage.wav) | 20/20 | 0.4199 | 2/182 |
| **Combined** | **3 synthetic speakers** | **60/60** | **0.4990** | **7/546** |

The closest match is the maximum cosine similarity among four synthetic reference clips scored by WeSpeaker. The median uses the intended speaker's similarity. These speakers were chosen during development. This small test does **not** predict how well a different person will be reproduced. One browser per speaker also cannot tell us which browser gives the best results. WebKit here is a browser engine test, separate from retail Safari.

Listen to [Ada, line 17](https://infinityscroll.github.io/caramel-2-gguf/samples/personal/17-ada.mp3) for an audible stumble. Whisper also transcribed “seven to five” as “7–5” on line 14 for all three voices. The scoring code counts the missing “to” on each. We kept those edits. Each clip and its automatic transcript are available in the **Personal ZIP** row.

## Scope of the comparison

The [main timing experiment](README.md) uses one full model with all three voices. These personal exports each have their own fitted correction and a single named voice. We did other work on the test computer during these runs. The personal and [control](control.md) timings are omitted from the listening page. The raw JSON preserves them.

The input archive for Ada was the public v0.1.0 ZIP. Emil and Sage used the v0.2.0 desktop base before the self-contained page was attached. Both versions have the same original weights and native speech builds. The only data the v0.2.0 builder consumes from the final release is that authenticated base. The [separate demo](https://infinityscroll.github.io/caramel-2-gguf/#demo) uses the completed v0.2.0 ZIP and its own included HTML. The movie accelerates the 31.2-second compilation 10× and cuts out extraction and process startup. The source and generated audio run at their original speeds. A simulated microphone fed by synthetic speech was also tested separately in Chrome.

## Repeat it

Use the [voice builder](https://infinityscroll.github.io/caramel-2-gguf/make.html) to make one app at a time using the corresponding recording and name above. Extract each separately. Start the included server from the extracted folder. This example uses the macOS runtime. Other platforms use the corresponding runtime subdirectory and executable.

```sh
runtime/macos-arm64/llama-server --offline --host 127.0.0.1 --port 8080 \
  -m models/caramel-2-Q4_0.gguf -mm models/mmproj-caramel-2-Q4_0.gguf \
  --cors-origins localhost -a caramel-2 -t 5 -np 1 -c 2048
```

From the repository in a second terminal, run `python bench/run.py --mode baked build/one/ada --voices ada`. Repeat with the appropriate exported app, name and folder for Emil and Sage. Shut down each server before starting the next. Then use the [scoring prerequisites](README.md).

```sh
python bench/score.py --whisper models/asr --wespeaker models/we.onnx build/one/ada build/one/emil build/one/sage
python bench/personal.py build/one build/personal
```

To record the pair digests too, put each personal app's `licenses/weights.json` in `build/one/` as `ada-hashes.json`, `emil-hashes.json` or `sage-hashes.json` before collecting. Once the other runs are present, `python bench/pack.py build --all --site build/site --zip build/Caramel-300.zip` produces all 300 previews, raw WAVs and scores.
