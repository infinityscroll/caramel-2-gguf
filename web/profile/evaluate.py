"""Evaluate features alone, without a synthesizer, on alternate prompts."""

import argparse
import hashlib
import struct
from pathlib import Path

import numpy as np
from train import FIXTURE, HELD, MAGIC, PROJECTIONS, WIDTH, load, metrics, predict

HERE = Path(__file__).resolve().parent


def model(path):
    data = path.read_bytes()
    if struct.unpack("<8sII", data[:16]) != (MAGIC, WIDTH, PROJECTIONS):
        raise ValueError("Wrong projection layout")
    values = np.frombuffer(data, "<f", 2 * PROJECTIONS + 2 * 88, offset=16)
    b, s, lo, hi = np.split(values, [PROJECTIONS, 2 * PROJECTIONS, 2 * PROJECTIONS + 88])
    q = np.frombuffer(data, np.int8, offset=16 + values.nbytes).reshape(PROJECTIONS, WIDTH)
    return b, s, lo, hi, q


def main(dataset, weights):
    with dataset.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != FIXTURE:
            raise SystemExit("Expected the release feature fixture")
    names, _, _, _, means, y = load(dataset)
    p = predict(means, model(weights))
    hold = np.array([n.split("__")[0] in HELD for n in names])
    metrics(y[hold], p[hold])
    measured = dict(zip(names, y, strict=True))
    estimated = dict(zip(names, p, strict=True))
    all_names = sorted({n.split("__")[0] for n in names})
    # Match the feature weights of the initial student. The per-channel
    # standard deviations are computed only on the training presets.
    emphasis = np.r_[
        [2.0, 1.3, 0.8, 0.3, 0.8, 0.1, 0.3, 0.3],
        np.ones(24),
        np.full(16, 0.6),
        np.full(16, 0.45),
        np.full(24, 0.3),
    ]
    scale = emphasis / np.maximum(0.01, y[~hold].std(0))
    for method, query in [("measured", measured), ("projected", estimated)]:
        for candidates in [all_names, sorted(HELD)]:
            ranks = []
            for src, dest in [(1, 7), (7, 10), (10, 14), (14, 1)]:
                options = np.stack([measured[f"{n}__{dest:04d}"] for n in candidates])
                for name in sorted(HELD):
                    delta = options - query[f"{name}__{src:04d}"]
                    dist = np.sum(np.square(delta * scale), axis=1)
                    ranks.append(1 + np.argsort(dist).tolist().index(candidates.index(name)))
            print(
                f"{method}, {len(candidates)} alternatives. "
                f"Top 1 {ranks.count(1)}/{len(ranks)}, top 3 {sum(r <= 3 for r in ranks)}/{len(ranks)}"
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--model", type=Path, default=HERE / "rows.bin")
    args = parser.parse_args()
    main(args.data, args.model)
