# Pocket readback test

The [recorded run](scored.json) covers 40 new lines generated at 24 kHz. Every voice reads the same four sentences. The ten Kokoro presets are absent from model training and all training blends. These are synthetic development checks. The results cannot establish real-world speaker identity, naturalness, phone speed or performance on noisy recordings.

| Check | Result |
| --- | ---: |
| Speech produced | 124.125 s |
| Time in the JavaScript synthesis calls | 2.87 s |
| Whisper base.en word edits | 10 / 390 |
| Lines with an edit | 10 / 40 |
| Closest synthetic reference among ten | 14 / 40 |
| Median cosine to the intended speaker | 0.265 |

The model often made distinct voices, but the closest speaker was incorrect on 26 of 40 readings. The recognizer also confused the word “beep” with words including “beat”. A person judging the same clips can disagree with both automatic measures.

The [fixture](voices.json) contains four prompts and two measurements per synthetic speaker. `packet` is an 88-byte profile in base64 derived directly from one Kokoro reading of prompt 1 in the [shared input file](../../lite/training/inputs.bin.gz). `reference` is a normalized WeSpeaker embedding, little-endian float32 in base64, from a separate reading of prompt 7. Prompt indices start at zero. The saved packets and reference vectors freeze this particular stochastic draw from Kokoro. Synthesis reads the packets only. Scoring compares each output with all ten reference vectors. The Caramel prompt projection is tested [separately](../../profile/README.md).

Timing covers the synchronous `speak` call, including its first invocation on an Apple M5 using Node 24.24.0. It excludes fetching the model, loading the decoder, profile extraction, voice compilation and file writes. The benchmark uses no WebGPU.

## Replay

From `web/pocket`, generate the WAVs using Node 24.

```sh
node eval/render.cjs build/eval
```

To regenerate the WAVs and score them, use the [benchmark dependencies](../../../bench/requirements.txt) and local Whisper base.en and WeSpeaker ResNet34-LM files described in [the benchmark guide](../../../bench/README.md). Pass paths to these files as appropriate. The output directory will contain `run.json`, `scored.json` and the audio.

```sh
python eval/replay.py --out build/eval \
  --whisper ../../models/asr --wespeaker ../../models/we.onnx
```
