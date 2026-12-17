"""Collect three independent browser-built, one-voice benchmark directories.

Input is one bench/score.py directory per voice. The ZIP's licenses/weights.json
for each pair can be included in the parent folder as <name>-hashes.json.
"""

from __future__ import annotations

import argparse
import json
import shutil
import statistics
from pathlib import Path

VOICES = ("ada", "emil", "sage")


def collect(source, out):
    trials = []
    signature = None
    exports = {}
    for name in VOICES:
        raw = json.loads((source / name / "scored.json").read_text())
        config = {k: raw[k] for k in ("build", "steps", "cfg", "prompts_sha256")}
        if signature is None:
            signature = config
        if signature != config or raw["mode"] != "baked":
            raise ValueError("Use the same build, settings, prompts and named-voice mode.")
        hashes = source / (name + "-hashes.json")
        if hashes.exists():
            exports[name] = json.loads(hashes.read_text())["weights"]
        rows = raw["trials"]
        expected = [f"{i:02}-{name}.wav" for i in range(1, 21)]
        if [r["file"] for r in rows] != expected or not all(r["voice"] == name for r in rows):
            raise ValueError("Use 20 consecutive takes for each named voice.")
        trials.extend(rows)
    out.mkdir(parents=True, exist_ok=False)
    trials.sort(key=lambda x: x["file"])
    for r in trials:
        shutil.copyfile(source / r["voice"] / r["file"], out / r["file"])
    words = sum(r["words"] for r in trials)
    edits = sum(r["edits"] for r in trials)
    result = {
        **signature,
        "mode": "personal",
        "note": "One browser-built slim model per speaker. Latency was recorded under mixed system load. Do not compare it with the main speed test.",
        "weights": exports,
        "readback": {
            "words": words,
            "edits": edits,
            "wer": round(edits / words, 4),
            "lines_with_edits": sum(r["edits"] > 0 for r in trials),
            "matched_reference": sum(r["closest"] == r["voice"] for r in trials),
            "compared": len(trials),
            "median_cosine": round(statistics.median(r["similarity"][r["voice"]] for r in trials), 4),
        },
        "trials": trials,
    }
    (out / "scored.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(result["readback"])


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("out", type=Path)
    a = p.parse_args()
    collect(a.source, a.out)
