"""Render the synthetic Kokoro teacher voice for training. No microphone or voice uploads."""

import argparse
import gzip
import hashlib
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from kokoro_onnx.tokenizer import Tokenizer

HERE = Path(__file__).resolve().parent
CHECKSUMS = {
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
    "kokoro-v1.0.int8.onnx": "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c",
}
VOICES = {
    "captain": ("am_fenrir", "am_puck", 0.68, 1.03),
    "ada": ("af_bella", "af_nicole", 0.72, 1.04),
}


def load(directory, name, threads):
    for filename, expected in CHECKSUMS.items():
        if hashlib.sha256((directory / filename).read_bytes()).hexdigest() != expected:
            raise ValueError(f"Unexpected contents of {filename}")
    voices = np.load(directory / "voices-v1.0.bin")
    a, b, weight, speed = VOICES[name]
    style = voices[a] * weight + voices[b] * (1 - weight)
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(directory / "kokoro-v1.0.int8.onnx"),
        sess_options=options,
        providers=["CPUExecutionProvider"],
    )
    return session, style, speed


def prompts():
    voc = json.loads((HERE.parent / "model/config.json").read_text())["vocab"]
    voc = {i: k for k, i in voc.items()}
    voc.update({1: "", 2: "", 3: " ", 75: "ən"})
    alphabet = Tokenizer().vocab
    raw = gzip.decompress((HERE / "inputs.bin.gz").read_bytes())
    assert hashlib.sha256(raw).hexdigest() == "c0961cef64662e5c12381789a333849716d09b8c5e51af1ace86858520b8facd"
    raw = np.frombuffer(raw, "u1")
    for p in np.split(raw, np.flatnonzero(raw == 1)[1:]):
        ipa = [["", "ˈ", "ˌ"][x // 76] + voc[x % 76] for x in p]
        ids = [0] + [alphabet[char] for phoneme in ipa for char in phoneme] + [0]
        labels = [1] + [len(phoneme) for phoneme in ipa[1:-1]] + [1]
        assert len(ids) == sum(labels)
        yield p, ids, labels


def predict(item, session, style, speed):
    p, ids, labels = item
    wave, d = session.run(
        None,
        {
            "input_ids": np.array([ids], dtype=np.int64),
            "style": style[len(ids) - 3],
            "speed": np.array([speed], "f"),
        },
    )
    d = np.add.reduceat(d, np.cumsum([0, *labels[:-1]])).astype("i2")
    assert d.sum() * 600 == len(wave)
    return {"p": p, "d": d, "w": wave}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--voice", choices=VOICES, required=True)
    parser.add_argument("--models", type=Path, default=Path("."))
    parser.add_argument("--out", type=Path, default=Path("wav"))
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--stride", type=int, default=1)
    parser.add_argument("--limit", type=int, default=1400)
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    teacher = load(args.models, args.voice, args.threads)
    start = time.perf_counter()
    seconds = k = 0
    for i, item in enumerate(prompts()):
        if i >= args.limit:
            break
        if (i - args.offset) % args.stride != 0:
            continue
        fn = args.out / f"{i:04}.npz"
        if fn.exists():
            continue
        data = predict(item, *teacher)
        tmp = fn.with_suffix(".tmp.npz")
        np.savez(tmp, **data)
        tmp.replace(fn)
        seconds += len(data["w"]) / 24000
        k += 1
        if k < 3 or k % 20 == 0:
            print(
                i,
                k,
                round(time.perf_counter() - start, 2),
                round(seconds, 2),
                flush=True,
            )


if __name__ == "__main__":
    main()
