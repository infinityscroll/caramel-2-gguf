"""Regenerate synthetic examples from local model files. No network or microphone.

The published feature fixture fixes the stochastic Kokoro outputs. This slower
procedure generates a fresh draw with the same source voices and phonemes.
"""

import argparse
import gzip
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import pyworld as pw
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks, resample_poly

HERE = Path(__file__).resolve().parent
CORPUS = HERE / "corpus.json.gz"
TAGS = {
    "corpus.json.gz": "7adbd68be55d8e2b110a39c81b657fd3c886c5556e64819894858422f219a87b",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
    "kokoro-v1.0.int8.onnx": "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c",
    "mmproj-caramel-2-Q4_0.gguf": "4c12edde3008d8fd76e240c0f008d5ca5cec4ed8f4bf87628a71e04370a6be67",
}


def verified(path):
    with path.open("rb") as source:
        h = hashlib.file_digest(source, "sha256")
    if h.hexdigest() != TAGS[path.name]:
        raise ValueError("Unexpected digest for " + str(path))
    return path


def targets(pcm, count):
    """WORLD moments, one frame every 12.5 ms. The patch length is 160 ms."""
    x = np.asarray(pcm, "d")
    x = x / max(1e-6, np.abs(x).max())
    f, t = pw.dio(x, 16000, frame_period=12.5, f0_floor=57.0, f0_ceil=450.0)
    f = pw.stonemask(x, f, t, 16000)
    s = pw.cheaptrick(x, f, t, 16000, fft_size=1024)
    a = pw.d4c(x, f, t, 16000, fft_size=1024)
    cep = np.fft.irfft(np.log(s.clip(1e-13, 100.0)), axis=1)[:, 1:41]
    power = 0.5 * np.log(np.maximum(1e-14, s.mean(axis=1)))
    threshold = np.quantile(power, 0.95)
    speech = power > threshold - 3.8
    voiced = speech & (f > 56.0) & (f < 460.0)
    if voiced.sum() < 6:
        raise ValueError("Insufficient voiced frames")
    hz = np.log(np.clip(f[voiced], 65.0, 390.0) / 120.0)
    hz = np.clip(hz, *np.quantile(hz, [0.08, 0.92]))
    noisy = speech & ~voiced
    if noisy.sum() < 4:
        noisy = speech
    valid = voiced & (a[:, 0] < 0.9)
    if valid.sum() < 4:
        valid = voiced
    noise = np.log(a[valid][:, [192, 384]].clip(0.05, 1.0))
    energy = gaussian_filter1d(np.maximum(power, threshold - 4.0), 2.0)
    peaks, _ = find_peaks(energy, distance=7, prominence=0.45)
    duration = (np.flatnonzero(speech)[-1] - np.flatnonzero(speech)[0] + 1) / 80.0
    rhythm = np.clip(len(peaks) / max(0.5, duration), 1.0, 9.0)
    profile = np.r_[
        hz.mean(),
        hz.std(),
        voiced.sum() / speech.sum(),
        rhythm,
        noise.mean(0),
        power[speech].std(),
        power[voiced].mean() - power[noisy].mean(),
        cep[voiced].mean(0),
        cep[voiced, :16].std(0),
        cep[noisy, :24].mean(0),
    ]
    frame = np.zeros((len(t), 91), dtype="f")
    frame[voiced, 0] = hz
    frame[:, 2] = voiced
    frame[valid, 4:6] = noise
    frame[voiced, 8:48] = cep[voiced]
    frame[noisy, 64:88] = cep[noisy, :24]
    frame[:, 88:] = np.column_stack([speech, noisy, valid])
    patch = np.zeros((count, 91), "d")
    idx = np.floor(t.astype("f") / 0.16).astype(int)
    keep = idx < count
    np.add.at(patch, idx[keep], frame[keep])
    return (patch.astype("f") / 12.8).astype("<f2"), profile.astype("<f")


def write_fixture(records, path):
    keys = sorted(records)
    rows, sums, profiles, digests = zip(*(records[k] for k in keys), strict=True)
    np.savez_compressed(
        path,
        names=np.asarray(keys),
        counts=np.asarray([len(r) for r in rows], "<i2"),
        rows=np.vstack(rows).astype("u1"),
        targets=np.vstack(sums).astype("<f2"),
        profiles=np.vstack(profiles).astype("<f"),
        wav_sha256=np.asarray(digests, "S64"),
    )


def regenerate(args):
    import io

    import onnxruntime as ort
    import soundfile as sf

    sys.path.insert(0, str(args.repository))
    import bake

    class Cached(bake.Model):
        def __init__(self, path, architecture):
            super().__init__(path, architecture)
            self.decoded = {}

        def __call__(self, k):
            if k not in self.decoded:
                self.decoded[k] = super().__call__(k)
            return self.decoded[k]

    encoder = Cached(verified(args.gguf / "mmproj-caramel-2-Q4_0.gguf"), "clip")
    data = json.loads(gzip.decompress(verified(CORPUS).read_bytes()))
    voices = np.load(verified(args.kokoro / "voices-v1.0.bin"))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(verified(args.kokoro / "kokoro-v1.0.int8.onnx")),
        sess_options=options,
        providers=["CPUExecutionProvider"],
    )
    records = {}
    for name, scripts in data["scripts"].items():
        style = voices[name]
        for p in scripts:
            ids = data["tokens"][str(p)]
            wave = session.run(
                None,
                {
                    "input_ids": np.array([ids], dtype=np.int64),
                    "style": style[len(ids) - 3],
                    "speed": np.array([1.0], "f"),
                },
            )[0]
            wav = io.BytesIO()
            sf.write(wav, wave, 24000, format="WAV", subtype="PCM_16")
            digest = hashlib.sha256(wav.getvalue()).hexdigest()
            wav.seek(0)
            x, _ = sf.read(wav, dtype="float32")
            pcm = resample_poly(x, 2, 3).astype("f")[:192000]
            if len(pcm) < 32000:
                pcm = np.pad(pcm, (0, 32000 - len(pcm)))
            with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
                states = bake.encode(encoder, pcm)
            if not np.isfinite(states).all():
                raise ArithmeticError("Unexpected non-finite encoding")
            rows = bake.g.quants.quantize(states, bake.Q.Q4_0)
            # The initial matched prompts used full-precision resampling.
            ref = resample_poly(x.astype("d"), 2, 3) if p in (1, 7, 10, 14) else pcm
            moments, profile = targets(ref, len(rows))
            records[f"{name}__{p:04d}"] = (rows, moments, profile, digest)
            if args.smoke:
                write_fixture(records, args.output)
                return
        print(name, len(records), flush=True)
    write_fixture(records, args.output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kokoro", type=Path)
    parser.add_argument("gguf", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--repository", type=Path, default=HERE.parents[1])
    parser.add_argument(
        "--smoke",
        action="store_true",
        help="Generate just one teaching example to verify the toolchain",
    )
    regenerate(parser.parse_args())
