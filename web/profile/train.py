"""Fit a compact map from Caramel-2 Q4_0 speaker rows to 88 acoustic values.
Run with one thread per BLAS process if sharing your computer with other jobs.
"""

import argparse
import hashlib
import struct
from pathlib import Path

import numpy as np

HELD = frozenset(
    [
        "af_alloy",
        "af_jessica",
        "am_echo",
        "am_liam",
        "am_santa",
        "if_sara",
        "im_nicola",
        "ef_dora",
        "pm_alex",
        "zf_xiaobei",
    ]
)
FIXTURE = "8b35f638fdfc98f5a933d6e04d8e51ddef545f8b33ddb5fe7731e3df6f79b9ae"
MAGIC = b"CAPR0001"
WIDTH, PROJECTIONS = 2048, 91
DIRECT = np.r_[1, 3, 6, 7, 48:64]
GROUPS = {
    "pitch": [0],
    "range": [1],
    "voicing": [2],
    "rhythm": [3],
    "noise": [4, 5],
    "contrast": [6, 7],
    "voiced": slice(8, 48),
    "spread": slice(48, 64),
    "frication": slice(64, 88),
}


def unpack(q4):
    blocks = q4.reshape(-1, 64, 18)
    scale = blocks[:, :, :2].copy().view("<f2").astype("f")
    codes = np.concatenate((blocks[:, :, 2:] & 15, blocks[:, :, 2:] >> 4), axis=-1)
    return ((codes.astype("f") - 8) * scale).reshape(-1, WIDTH)


def mm(x, y):
    # Apple Accelerate can raise stale floating-point flags in NumPy.
    # Inspect the actual matrix result before using it.
    with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
        z = x @ y
    if not np.isfinite(z).all():
        raise ArithmeticError("Unexpected non-finite product")
    return z


def regression(x, y, penalty):
    # A small ridge penalty relative to the average activation variance
    # keeps the solution useful for voices absent from the training set.
    x, y = x.astype("d"), y.astype("d")
    center, base = x.mean(0), y.mean(0)
    x -= center
    y -= base
    gram = mm(x.T, x)
    gram.flat[:: len(gram) + 1] += gram.diagonal().mean() * penalty
    w = np.linalg.solve(gram, mm(x.T, y))
    return w, base - mm(center, w)


def fit(x, target, means, labels):
    # Patch supervision preserves the relationship between periodic frames
    # and their spectral moments. Spread and tempo use the whole utterance.
    w, b = regression(x, target, 0.08)
    w[:, DIRECT], b[DIRECT] = regression(means, labels[:, DIRECT], 2.0)
    # Remove the response shift from rounding the weights to signed bytes.
    s = np.maximum(1e-12, np.abs(w).max(axis=0) / 127)
    q = np.rint(w / s).astype(np.int8)
    b += mm(means.mean(0), w - q * s)
    low = labels.mean(0) - 4 * labels.std(0)
    high = labels.mean(0) + 4 * labels.std(0)
    low[:4] = [np.log(65 / 120), 0.025, 0.1, 1.0]
    high[:4] = [np.log(360 / 120), 0.45, 0.99, 9.0]
    high[4:6] = np.minimum(0.0, high[4:6])
    low[48:64] = np.maximum(0.01, low[48:64])
    return (
        b.astype("<f"),
        s.astype("<f"),
        low.astype("<f"),
        high.astype("<f"),
        q.T.copy(),
    )


def pack(params):
    return struct.pack("<8sII", MAGIC, WIDTH, PROJECTIONS) + b"".join(a.tobytes() for a in params)


def predict(means, params):
    b, s, low, high, q = params
    z = mm(means.astype("d"), q.T) * s + b
    voiced = z[:, 2:3].clip(0.18, 0.96)
    z[:, 0:1] /= voiced
    z[:, 8:48] /= voiced
    z[:, 2:3] /= z[:, 88:89].clip(0.37, 0.99)
    z[:, 4:6] /= z[:, 90:91].clip(0.11, 0.89)
    z[:, 64:88] /= z[:, 89:90].clip(0.08, 0.70)
    return np.clip(z[:, :88], low, high).astype("f")


def metrics(y, p):
    var = y.var(0)
    err = ((p - y) ** 2).mean(0)
    for name, idx in GROUPS.items():
        print(f"{name:12} R²={1 - err[idx].sum() / var[idx].sum():.3f}")
    pitch = np.abs(y[:, 0] - p[:, 0]) * 12 / np.log(2)
    print(f"Mean absolute pitch error {np.mean(pitch):.3f} semitones, median {np.median(pitch):.3f}")


def load(path):
    with np.load(path, allow_pickle=False) as data:
        names = data["names"]
        count = data["counts"]
        x = unpack(data["rows"])
        z, y = data["targets"].astype("f"), data["profiles"].astype("f")
    assert len(y) == len(names) == len(count) and count.sum() == len(z) == len(x)
    assert z.shape[1] == PROJECTIONS and y.shape[1] == 88
    assert np.isfinite(x).all() and np.isfinite(y).all() and np.isfinite(z).all()
    means = np.add.reduceat(x.astype("d"), np.r_[0, np.cumsum(count[:-1])], axis=0) / count[:, None]
    return names, count, x, z, means, y


def main(source, output):
    names, count, x, z, means, y = load(source)
    synthetic = np.array(["__" in n for n in names])
    test = np.array([n.split("__")[0] in HELD for n in names])
    train = synthetic & ~test
    keep = np.repeat(train, count)
    print(
        "Training",
        train.sum(),
        "clips,",
        keep.sum(),
        "patches. Held out",
        test.sum(),
        "clips.",
    )
    params = fit(x[keep], z[keep], means[train], y[train])
    output.write_bytes(pack(params))
    prediction = predict(means, params)
    metrics(y[test], prediction[test])
    return dict(zip(names, prediction, strict=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--regenerated",
        action="store_true",
        help="Accept your own freshly generated examples instead of the pinned release fixture",
    )
    args = parser.parse_args()
    if not args.regenerated:
        with args.data.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != FIXTURE:
                raise SystemExit(
                    "Feature checksum mismatch. Use --regenerated only with your own locally generated dataset."
                )
    main(args.data, args.output)
