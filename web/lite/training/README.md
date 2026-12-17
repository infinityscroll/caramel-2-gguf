# Training the small picture voices

This recipe creates a new student model for each synthetic speaker. The bundled packed weights provide deterministic offline builds. Training uses stochastic teacher audio and MLX optimization, so retraining may yield different parameter values.

| Student | First voice | Second voice | First weight | Speed | Utterances requested |
| --- | --- | --- | ---: | ---: | ---: |
| Captain | am_fenrir | am_puck | 0.68 | 1.03 | 1,400 |
| Ada | af_bella | af_nicole | 0.72 | 1.04 | 1,200 |

The blend formula is `weight * first + (1 - weight) * second`. These are the Kokoro voices behind the two example references. No personal recordings, Caramel-2 weights, speaker embeddings or tiny-voca audio are used for training. The students model the speakers acoustically and can sound different from the originals.

## Inputs

Download `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` from [thewh1teagle's Kokoro-ONNX model release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1). The [teacher script](teacher.py) checks their SHA-256 digests. The upstream [Kokoro-82M model card](https://huggingface.co/hexgrad/Kokoro-82M) identifies the model license.

The supplied [inputs](inputs.bin.gz) encode pronunciations for 6,800 lines drawn from 15 works of public-domain English literature. These speakers use prefixes of that same fixed order. A byte stores one vocabulary ID plus 76 times the stress level. IDs 1 and 2 delimit utterances. The uncompressed digest is `c0961cef64662e5c12381789a333849716d09b8c5e51af1ace86858520b8facd`. To verify the selection against exact local copies of the editions in [books.json](books.json), run `python training/verify_inputs.py path/to/books` from the decoder directory.

## Train

Start in the directory containing `build.py` on an Apple Silicon Mac with Python 3.12. Use an empty working directory per speaker to avoid mixing cached teacher examples. Point `models` to the folder containing the two downloaded files. Each teacher run takes several minutes on the test Mac. The browser player needs none of these tools or downloaded files.

```sh
root="$PWD"
models="$root"
python3.12 -m venv .venv-audio
.venv-audio/bin/python -m pip install numpy==2.2.6 kokoro-onnx==0.6.1 onnxruntime==1.32.0 phonemizer==3.6.0 espeakng-loader==0.2.4 pyworld==0.3.5 setuptools==80.9.0
python3.12 -m venv .venv-train
.venv-train/bin/python -m pip install numpy==2.2.6 mlx==0.32.5

for voice in captain ada
do
  count=1400
  if [ "$voice" = ada ]
  then
    count=1200
  fi
  mkdir -p "$root/build/$voice"
  cd "$root/build/$voice" || exit 1
  "$root/.venv-audio/bin/python" "$root/training/teacher.py" --voice "$voice" --models "$models" --limit "$count"
  "$root/.venv-audio/bin/python" "$root/training/features.py" --limit "$count"
  "$root/.venv-train/bin/python" "$root/training/train.py" --count "$((count/50))" --steps 6500 --out "$voice.npz"
  "$root/.venv-train/bin/python" "$root/build.py" --weights "$voice.npz" --out "$root/build/$voice.js"
done
cd "$root" || exit 1
```

## Method

The teacher converts each input ID to an IPA string, includes the stress marks and groups the returned token durations back into one duration per input ID. The recipe renders synthetic speech directly from the Kokoro ONNX graph. Duration frames are 25 ms at 24 kHz. The [feature extractor](features.py) runs [WORLD](https://github.com/mmorise/World) through [PyWORLD](https://github.com/JeremyCCHsu/Python-Wrapper-for-World-Vocoder), producing aligned 12.5 ms pitch, voicing, aperiodicity and log-spectrum features.

The [training code](train.py) accepts lines up to 80 tokens and 576 frames. The first 24 retained prompts are a diagnostic batch. The first 200 supply normalization statistics, including those diagnostic prompts. AdamW fits 128-frame crops in batches of 24. The loss combines duration error, acoustic trajectories, spectral differences and temporal changes. The model learns 696,983 parameters. Before packaging, the exporter combines the stress and phoneme tables and folds an inverse cosine transform into the prediction head. Each voice uses the same [tensor layout](../model/layout.json).
