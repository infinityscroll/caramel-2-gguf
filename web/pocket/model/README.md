# Training Pocket

The network learns phoneme durations, pitch, periodicity, noise and spectral envelopes from synthetic English speech. It uses 44 preset styles from [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), [200 additional blends](blends.json) of those styles and [two synthetic anchor voices](../../lite/training/README.md). No personal audio, Caramel-2 weights or tiny-voca speech examples enter this fit.

Kokoro renders 20 lines per preset, three lines per additional blend, 1,400 lines for Captain and 1,200 for Ada. Captain's training key is `jasper`. The script applies the English pronunciations from [the shared prompt set](../../lite/training/inputs.bin.gz) to every style. It reserves 24 retained lines per anchor, removes utterances over 576 frames or 80 tokens and excludes the ten speakers listed in [dataset.py](dataset.py) entirely, including from blends. This fit used 4,027 utterances comprising 1,091,680 frames or 3.79 hours.

The recording analyzer and the training feature extractor use different sample rates. [render.py](render.py) measures 88 input features at 16 kHz with the same WORLD analysis as [the microphone frontend](../../profile/README.md). The [teacher feature extractor](../../lite/training/features.py) supplies outputs at 24 kHz every 12.5 ms. The profile input combines a randomly selected utterance with that speaker's average. The training objective includes phoneme duration, spectrum and pitch errors and differences in the means and variation of voiced cepstral coefficients. A second term preserves how these coefficients move together over a 50 ms interval.

## Generate training examples

Start in `web/pocket` on Apple Silicon with Python 3.12. Download the two [Kokoro ONNX files](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) called `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` into the directory named by `models` below. The [shared teacher script](../../lite/training/teacher.py) verifies their hashes. Use an empty build directory to avoid mixing cached data. If the two anchor datasets are already available, reuse their `wav` and `labels` directories under `build/captain` and `build/ada` and skip the loop.

```sh
set -eu
root="$PWD"
models="$root"
teacher="$root/../lite/training"
python3.12 -m venv .venv-audio
python3.12 -m venv .venv-train
audio="$root/.venv-audio/bin/python"
train="$root/.venv-train/bin/python"
"$audio" -m pip install numpy==2.2.6 kokoro-onnx==0.6.1 onnxruntime==1.32.0 phonemizer==3.6.0 espeakng-loader==0.2.4 pyworld==0.3.5 setuptools==80.9.0 scipy==1.18.1 soundfile==0.14.0
"$train" -m pip install numpy==2.2.6 mlx==0.32.5
mkdir -p "$root/build"
for voice in captain ada
do
  count=1400
  if [ "$voice" = ada ]
  then
    count=1200
  fi
  mkdir -p "$root/build/$voice"
  cd "$root/build/$voice"
  "$audio" "$teacher/teacher.py" --voice "$voice" --models "$models" --limit "$count"
  "$audio" "$teacher/features.py" --limit "$count"
done
cd "$root/build"
"$audio" "$root/model/render.py" --models "$models"
```

## Fit and pack

Continue in the same shell from the build directory. The initial checkpoint holds full-precision weights. Export quantizes matrix rows in the shared acoustic network, retains float32 coefficients for the small conditioning network and fills the offsets in the JavaScript template. The packet format stays fixed across models.

```sh
"$train" "$root/model/train.py" --out pocket.npz
"$train" "$root/model/pack.py" pocket.npz export
cmp export/transfer.js "$root/transfer.js"
node "$root/test.cjs" export/transfer.bin
```

The `--smoke` switch on the rendering command checks a single example. After generating the full dataset, run training with `--steps 1` to check shapes and packing. A single training step cannot produce usable speech. Full training uses 15,000 optimizer steps. Kokoro draws random excitation internally and training depends on the MLX implementation. Retraining may produce different parameter values. The [distributed model](../../../docs/transfer.bin) supplies the exact weights for offline builds.
