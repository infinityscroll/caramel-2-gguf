"""Extract minimum-phase log spectrum, pitch and band noise levels."""

import argparse
import time
from pathlib import Path

import numpy as np
import pyworld as world


def extract(filename):
    with np.load(filename) as data:
        w = data["w"].astype("f8")
        p, d = data["p"], data["d"] * 2
    f, t = world.dio(w, 24000, frame_period=12.5, f0_floor=57.0, f0_ceil=350.0)
    f = world.stonemask(w, f, t, 24000)[:-1]
    t = t[:-1]
    voiced = f > 55
    if not np.any(voiced):
        raise ValueError(f"No voice in {filename}")
    f[~voiced] = 0
    spectrum = world.cheaptrick(w, f, t, 24000, fft_size=1024)
    ap = world.d4c(w, f, t, 24000, fft_size=1024)
    tonic = np.interp(t, t[voiced], np.log(f[voiced] / 120.0))
    vuv = ap[:, 0] < 0.9
    if np.any(vuv):
        noise = np.stack([np.interp(t, t[vuv], np.log(ap[vuv, j])) for j in [128, 256, 384]], axis=-1)
    else:
        noise = np.zeros((len(t), 3))
    coeff = np.fft.irfft(np.log(spectrum.clip(1e-14, 10.0)), axis=1)[:, :96]
    coeff[:, 0] *= 0.5
    assert len(f) == d.sum()
    y = np.column_stack([tonic, vuv, noise, coeff]).astype("f")
    return p, d, y


def generate(limit, start, wait):
    Path("labels").mkdir(exist_ok=True)
    for base in range(start, limit, 50):
        fn = Path("labels") / f"{base // 50:04d}.npz"
        if fn.exists():
            continue
        pairs = []
        for i in range(base, min(base + 50, limit)):
            path = Path(f"wav/{i:04d}.npz")
            while wait and (not path.exists() or time.time() - path.stat().st_mtime < 0.25):
                time.sleep(0.4)
            pairs.append(extract(path))
        p, d, y = map(np.concatenate, zip(*pairs, strict=True))
        print(fn, len(p), len(y), round(len(y) / 80))
        np.savez(fn, p=p, d=d, y=y.astype("f2"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--wait", action="store_true")
    args = parser.parse_args()
    generate(args.limit, args.start, args.wait)
