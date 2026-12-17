#!/usr/bin/env python3
"""Independent local readback of a saved speech run. No network calls."""

import argparse
import hashlib
import json
import math
import re
import statistics
from pathlib import Path

import numpy as np
import sherpa_onnx as so
import soundfile as sf
from faster_whisper import WhisperModel
from scipy.signal import resample_poly

WE_HASH = "ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b"
VOICE_DIR = Path(__file__).resolve().parents[1] / "voices"
NAMES = ("ada", "emil", "sage", "rory")
NUMBERS = dict(
    enumerate(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"])
)


def words(s):
    terms = re.findall("[a-z0-9]+", s.lower().replace("'", "").replace("’", ""))
    return [NUMBERS.get(int(t), t) if t.isdigit() and len(t) <= 2 else t for t in terms]


def distance(xs, ys):
    row = list(range(len(ys) + 1))
    for i, x in enumerate(xs):
        new = [i + 1]
        for j, y in enumerate(ys):
            new.append(min(row[j] + (x != y), row[j + 1] + 1, new[-1] + 1))
        row = new
    return row[-1]


def read(path):
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    gcd = math.gcd(sr, 16000)
    return resample_poly(x.mean(axis=1), 16000 // gcd, sr // gcd).astype("f4")


def score(folder, asr, embed, vectors):
    report = json.loads((folder / "run.json").read_text(encoding="utf-8"))
    trials = report["trials"]
    for r in trials:
        samples = read(folder / r["file"])
        segments, _ = asr.transcribe(
            samples,
            beam_size=3,
            language="en",
            temperature=0.0,
            condition_on_previous_text=False,
            vad_filter=False,
        )
        heard = " ".join(s.text.strip() for s in segments)
        truth = words(r["text"])
        r.update(heard=heard, words=len(truth), edits=distance(truth, words(heard)))
        cos = vectors @ embed(samples)
        r["closest"] = NAMES[int(np.argmax(cos))]
        r["similarity"] = {n: round(float(s), 4) for n, s in zip(NAMES, cos, strict=True)}
        if r["edits"]:
            print(r["file"], r["edits"], heard)
    total = sum(r["words"] for r in trials)
    errors = sum(r["edits"] for r in trials)
    scores = [r["similarity"][r["voice"]] for r in trials if r["voice"] in NAMES]
    report["readback"] = {
        "words": total,
        "edits": errors,
        "wer": round(errors / total, 4),
        "lines_with_edits": sum(r["edits"] > 0 for r in trials),
        "matched_reference": sum(r["closest"] == r["voice"] for r in trials),
        "compared": len(scores),
        "median_cosine": round(statistics.median(scores), 4) if scores else None,
    }
    print(folder, report["readback"])
    (folder / "scored.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--whisper", type=Path, required=True)
    ap.add_argument("--wespeaker", type=Path, required=True)
    ap.add_argument("folders", nargs="+", type=Path)
    args = ap.parse_args()
    if hashlib.sha256(args.wespeaker.read_bytes()).hexdigest() != WE_HASH:
        ap.error("Unexpected WeSpeaker checkpoint, see bench/README.md")
    asr = WhisperModel(
        str(args.whisper), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True
    )
    model = so.SpeakerEmbeddingExtractor(
        so.SpeakerEmbeddingExtractorConfig(
            model=str(args.wespeaker), num_threads=2, debug=False, provider="cpu"
        )
    )

    def embed(x):
        stream = model.create_stream()
        stream.accept_waveform(16000, x)
        stream.input_finished()
        v = np.asarray(model.compute(stream), dtype="f4")
        return v / np.linalg.norm(v)

    refs = np.stack([embed(read(VOICE_DIR / f"{name}.wav")) for name in NAMES])
    for folder in args.folders:
        score(folder, asr, embed, refs)


if __name__ == "__main__":
    main()
