# From a recording to a named voice in stock llama.cpp

The [VoxCPM2 path in llama.cpp](https://github.com/ggml-org/llama.cpp/blob/b13414/docs/multimodal/tts.md#voxcpm2) already knows how to take a reference waveform and generate new audio. A bare conversion of Caramel-2 with no reference produced unreliable speech in our early tests. The useful question was whether a user could supply only text and a voice name to the ordinary CLI or API.

**What ships** is a modified pair of GGUF files. The name selects a sequence of speaker embeddings stored in the language model. The audio model contains a fitted correction to the residual input. This is an approximation of the reference path. It requires no changes to the inference binary.

## Recreate the pilot demonstration

From the repository root with [uv](https://docs.astral.sh/uv/) and a compatible llama.cpp build on PATH, run the following in a fresh working directory or choose a new output path. The input is an [included synthetic recording](../voices/captain.wav).

```sh
uv run bake.py --voice captain=voices/captain.wav --slim -o pilot
llama-tts -m pilot/caramel-2-Q4_0.gguf -mm pilot/mmproj-caramel-2-Q4_0.gguf \
  --tts-voice captain -t 6 -tb 6 -ngl 0 --no-mmproj-offload -c 1024 -n 40 \
  --seed 42 -p "Please look out the window. We are flying over the mountains." -o pilot.wav
```

The first command reads the 4.983 s reference **once**. The second accepts only the new text and the compiled pair. On the test Mac, the pair was 755,920,896 bytes and generated [2.56 s of speech](audio/captain.wav) in 6.71 s including CPU startup. The browser preview converts the CLI's float WAV to PCM16. The result is a selected demonstration. The [benchmark](../bench/README.md) uses a different, fixed test set.

Try `uv run caramel.py --model-dir pilot --studio` to give the model more lines. A slim pair omits the live AudioVAE encoder and saved original fusion weights. It cannot accept a new recording. To build another voice, start with the full pair again.

## What the converter changes

[convert.py](../convert.py) reads the original weights with NumPy. The student has a 14-layer MiniCPM backbone and a four-layer residual stack. The audio GGUF includes the feature encoder, residual stack, flow estimator, 16 kHz reference encoder and 48 kHz decoder. The matching layouts and folding conventions come from [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/b13414/conversion). See the [credits](../CREDITS.md).

- Repair the spellings of control IDs 103 and 104 to match the upstream audio prompt tokens. Keep every original embedding at its original ID. Map `<p:200>`, `<p:500>` and `<p:900>` to the Caramel IDs 73442–73444. A recognized marker does not guarantee precise timing.
- Set MiniCPM's embedding, residual and logit scales to one. Reorder rotary weights, fold the zero-step time term and resolve the AudioVAE weight normalization. Use the 48 kHz decoder conditioning row.
- Fit Q4_0 scales with three rounds of rounding and least-squares refinement per 32 weights. Keep keys, values and selected audio projections at Q8_0, the upsampling kernels at F16 and other AudioVAE tensors at F32. The file names describe the dominant weight layout. They do not imply four bits per parameter throughout.

The intermediate pair expects live reference audio. The released pair contains additional voice data.

## How a bake works

[bake.py](../bake.py) reads only the local models and the recordings during the fit. If the full pair isn't present, the script can download it first. All waveform processing and linear algebra run on CPU.

1. Downmix a 2–12 s clip, resample to 16 kHz and right-pad to a multiple of 2,560 samples. The causal encoder produces four 64-dimensional mean latents per 160 ms patch. The local feature transformer and projection turn each patch into a 2,048-dimensional speaker vector.
2. Append quantized rows to the token embedding table. Each voice has copies of the start and end reference markers and a row per patch. The TTS template prepends the right rows to the user's text using reserved user-defined token spellings. No extra start-of-sequence row is added to this prefix.
3. Run the backbone on the quantized rows and a [fixed set of 48 calibration phrases](../bake.py). Record hidden states from the voice positions and a separate collection from ordinary text and boundaries. The calibration text is absent at inference. No benchmark sentence is used for this fit.
4. Correct the fusion projection as described below. Write a matching pair with voice names and a shared ID. The full export retains a copy of the pre-bake fusion matrix, so a later bake removes the previous voice rows and starts the fit from the original matrix. The ID detects common mixups. Verify the release SHA-256 hashes for file integrity.

## Why token embeddings alone fall short

Let `h` be a backbone hidden state, `x` a speaker vector and `F` the finite scalar quantizer followed by its output projection. Split the fusion weight into `W_h` and `W_x`. Stock inference combines a real speaker position and a text position differently.

```text
reference position        W_h F(h) + W_x x + b
ordinary text position    W_h h            + b
```

A voice injected via the tokenizer takes the text path. For each of those positions, the desired change is `d = W_h F(h) + W_x x − W_h h`. We add an edit `E` to `W_h` and leave `W_x` and the bias alone.

**Protecting generated audio.** Every generated frame presented to that half of the fusion matrix lies in the affine image of the FSQ output layer. Use QR to find an orthonormal basis `U` for its weight columns and bias. With `P = I − U Uᵀ`, require `E U = 0`. This protects that direct multiplication for any such vector in exact arithmetic. It does not guarantee identical generated audio. Text states, the residual history, rounding and sampling can all change.

**Reducing collateral changes to text.** Stack speaker hidden states and desired changes by row in `H` and `D`. Let `T` contain text states. With `n` text rows the implementation solves the following small regularized system.

```text
K = H P
C = (T P)ᵀ (T P) / n + ε I
A = ε K C⁻¹ P
E = Dᵀ (A Kᵀ + λ I)⁻¹ A
```

We use linear solves with `ε = 0.03` and `λ = 1.25`. The edit has rank at most the number of voice positions before storage rounding. The active fusion weight is F16 by default. The corrections share capacity across voices, so baking one speaker and baking a group including that same speaker need not sound identical.

**Does this step help?** With only the speaker token rows, WeSpeaker chose the intended voice in 15/60 clips. With this correction it did so in 55/60. Whisper counted 12 and 18 word edits respectively. [Hear the six-clip comparison](https://infinityscroll.github.io/caramel-2-gguf/#control) and [reproduce the control](../bench/control.md).

These are local constraints on one projection. The [paired experiment](../bench/README.md) compares baked prompts to attaching the original clip on the same released pair. It does not compare with a different checkpoint or establish perceptual equivalence.

## Rebuild the release

Use Python 3.12 with the [pinned source manifest](../sources.json). The source download is about 2.58 GB. Leave several additional GB free for intermediate models and temporary files.

```sh
python fetch.py checkpoints
python fetch.py --check checkpoints
uv run convert.py checkpoints build/plain
uv run bake.py -m build/plain/caramel-2-Q4_0.gguf -mm build/plain/mmproj-caramel-2-Q4_0.gguf \
  --voice ada=voices/ada.wav --voice emil=voices/emil.wav --voice sage=voices/sage.wav \
  -o build/voices
uv run caramel.py --model-dir build/voices --studio
```

The original Caramel-2 checkpoint and the parent AudioVAE safetensors come from different repositories. Both are pinned by revision, length and SHA-256. Only load trusted weights. BLAS, numerical libraries and quantization can produce byte differences on another machine. The checksums in [weights.json](../weights.json) identify the distributed files.

For offline compiler use, prepare a Python environment with `python -m pip install -r requirements.txt scipy soundfile`, keep the two full weights locally and run `python bake.py --offline --cache caramel-models ...`. The `--offline` flag controls model downloads. A remote script URL or missing uv packages will still require network access.

## Limits

Speaker identity is approximate. Keep clips clean and avoid music, overlapping voices or long silence. The fit is not speaker authentication. A recipient who has a baked pair can synthesize new lines as that speaker. Only use audio with permission for that purpose. The pair should inherit the recording's access restrictions. Retain [Cloudy's notice](../NOTICE) and [Apache license](../LICENSE) in any redistribution.
