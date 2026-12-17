"""Combine anchor voices and a collection of synthetic speakers."""

import itertools
from pathlib import Path

import numpy as np

HOLDOUT = {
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
}
ANCHOR = {"ada", "jasper"}


def lines(path):
    for f in sorted(Path(path).glob("*.npz")):
        with np.load(f) as x:
            p, d, y = x["p"], x["d"], x["y"]
        start = 0
        for a, b in itertools.pairwise(np.r_[np.flatnonzero(p == 1), len(p)]):
            size = int(np.sum(d[a:b]))
            if size <= 576 and b - a <= 80:
                yield p[a:b], d[a:b], y[start : start + size]
            start += size


def gather(multidir="presets"):
    labels = []
    for name, path in [("ada", "ada/labels"), ("jasper", "captain/labels")]:
        for i, (p, d, y) in enumerate(lines(path)):
            if i < 24:
                continue
            labels.append((name, p, d, y))
    boundary = len(labels)
    for f in sorted(Path(multidir).glob("*.npz")):
        name = f.stem.split("__")[0]
        if name in HOLDOUT:
            continue
        with np.load(f) as data:
            p, d, y = data["p"], data["d"], data["y"]
        if len(y) <= 576 and len(p) <= 80:
            labels.append((name, p, d, y))
    base_end = len(labels)
    for f in sorted(Path("blends").glob("*.npz")):
        name = f.stem.split("__")[0]
        with np.load(f) as data:
            p, d, y = data["p"], data["d"], data["y"]
        if len(y) <= 576 and len(p) <= 80:
            labels.append((name, p, d, y))
    return labels, boundary, base_end


def profiles():
    initial, extra = {}, {}
    for f in sorted(Path("presets").glob("*.npz")):
        name, index = f.stem.split("__")
        if name in HOLDOUT:
            continue
        with np.load(f) as x:
            (initial if int(index) in [1, 7, 10, 14] else extra)[f.stem] = x["profile"]
    raw = initial.copy()
    for name in ("captain", "ada"):
        with np.load(Path(name) / "references.npz") as x:
            raw.update(x)
    raw.update(extra)
    for f in sorted(Path("blends").glob("*.npz")):
        with np.load(f) as x:
            raw[f.stem] = x["profile"]
    return raw


def styles(labels):
    raw = profiles()
    names = sorted({s[0] for s in labels})
    refs = {name: np.stack([v for key, v in raw.items() if key.startswith(name + "__")]) for name in names}
    means = np.stack([ref.mean(0) for ref in refs.values()])
    avg = means.mean(0)
    std = np.maximum(0.01, np.stack(list(raw.values())).std(0))
    weight = np.r_[
        [2.0, 1.2, 0.75, 0.4, 0.8, 0.01, 0.4, 0.3],
        np.ones(24),
        np.full(16, 0.7),
        np.full(16, 0.5),
        np.full(24, 0.4),
    ].astype("f")
    scale = weight / std
    centers = np.stack([refs[s[0]].mean(0) for s in labels])
    variants = []
    rr = np.random.default_rng(9)
    for j, (name, *_) in enumerate(labels):
        v = refs[name]
        chosen = v[rr.integers(len(v), size=8)]
        variants.append(0.76 * chosen + 0.24 * centers[j])
    return np.stack(variants), centers, avg, scale


def spectral_prior():
    """Map the low-band voice print to an additive log-spectrum baseline."""
    freq = np.arange(96, dtype="f") + 0.5
    taper = np.clip((64.0 - freq) / 5, 0, 1)
    prior = np.zeros((88, 96), "f")
    for start, stop, strength in ((8, 48, 0.5), (64, 88, 0.12)):
        prior[start:stop] = (
            np.cos((np.arange(stop - start) + 1)[:, None] * freq[None, :] * np.pi / 64)
            * taper[None, :]
            * strength
        )
    return prior


def pitch_scale(value):
    return np.clip(0.3 + 0.7 * value / 0.175, 0.72, 1.40)
