# Can embeddings alone carry the voice?

One change to the audio projector made a large difference on these short synthetic examples. [Listen to the two groups](https://infinityscroll.github.io/caramel-2-gguf/#control). The clips play in Ada, Emil, Sage order. All six use the second test prompt and seed 14676.

| Run | Ada | Emil | Sage | Closest match | Median similarity | Word edits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Voice rows only](rows-only.json) | 4/20 | 6/20 | 5/20 | 15/60 | 0.0528 | 12/546 |
| [Voice rows + correction](baked.json) | 19/20 | 20/20 | 16/20 | **55/60** | **0.4949** | 18/546 |
| [Live reference, for context](reference.json) | 20/20 | 20/20 | 17/20 | 57/60 | 0.4935 | 16/546 |

**Only the first two rows isolate the correction.** In the first, we restored the original fusion matrix, stored at the same F16 precision. The second is the ordinary release. They use the exact same backbone, template, voice names, speaker token rows, prompts, seeds, guidance and step count. [ablate.py](ablate.py) checks every other tensor in the projector against the released file. It also verifies the unchanged audio half of the fusion matrix. There is no second quantization of the rest of the network.

Without the correction, the three recordings often converge on a similar sounding voice for a given sentence. The speaker can change when the seed or sentence does. With the correction, the chosen voice is much easier to distinguish in the examples, at the cost of six additional automatic word edits across all 60 lines.

For each output, WeSpeaker chooses the nearest of four references by cosine similarity. The extra voice is Rory. Median similarity uses the score to the intended speaker, even when another voice is closer. These three synthetic voices were selected in development, and the test covers one seed per sentence. It does not estimate a real-world cloning success rate, accuracy on arbitrary speakers or perceptual quality. A system that says the right words in a different voice can score well on word error alone.

The control was run after the [main comparison](README.md) during other work on the same M5. The reported differences here concern speaker matching and transcripts. Use the original comparison for timing.

## Repeat the control

With the release files in `caramel-models` and Python 3.12, first create a diagnostic copy of the audio model. The original is never changed. The diagnostic keeps the same pair metadata, so keep it in a separate directory.

```sh
python -m pip install -r requirements.txt
python bench/ablate.py caramel-models/mmproj-caramel-2-Q4_0.gguf build/rows-only.gguf
llama-server -m caramel-models/caramel-2-Q4_0.gguf -mm build/rows-only.gguf \
  --host 127.0.0.1 -np 1 -c 2048 -a caramel-2 -t 5 --cors-origins localhost --port 8080
```

The diagnostic projector in this run had SHA-256 `08dabbd4d9c919dbc95cb97c7efd6ed352638a5a5b9766d86d66e55f3b274c43`. In another terminal, run the ordinary named-voice client. The `rows-only` label records which projector is running. It changes no request parameters.

```sh
python bench/run.py --mode rows-only build/control
python bench/score.py --whisper models/asr --wespeaker models/we.onnx build/control
```

The [scoring environment](README.md#reproduce) is separate. Compare the report against [baked.json](baked.json). [Download the 60 uncorrected WAVs](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/Caramel-2-rows-only.zip) or [the 180 main takes](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel-180.zip). The two listening examples concatenate the three raw clips for prompt 02 with 200 ms of silence between them.
