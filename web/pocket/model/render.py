"""Generate additional synthetic voice training data from the Kokoro teacher."""

import argparse
import gzip
import io
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

HERE = Path(__file__).resolve().parent
WEB = HERE.parents[1]
sys.path[:0] = [str(WEB / "lite/training"), str(WEB / "profile")]
import teacher  # noqa: E402
from dataset import HOLDOUT  # noqa: E402
from features import extract  # noqa: E402
from regenerate import CORPUS, targets, verified  # noqa: E402


def fingerprint(wave, full_precision):
    """Match the original profile extraction precision for each training subset."""
    buf = io.BytesIO()
    sf.write(buf, wave, 24000, format="WAV", subtype="PCM_16")
    buf.seek(0)
    pcm, _ = sf.read(buf, dtype="float32")
    if full_precision:
        pcm = resample_poly(pcm.astype("d"), 2, 3)
    else:
        pcm = resample_poly(pcm, 2, 3).astype("f")[:192000]
        pcm = np.pad(pcm, (0, max(0, 32000 - len(pcm))))
    return targets(pcm, 0)[1]


def jobs(voices):
    plans = json.loads(gzip.decompress(verified(CORPUS).read_bytes()))["scripts"]
    for name, ids in sorted(plans.items()):
        if name not in HOLDOUT:
            assert len(ids) == 20
            for i in ids:
                yield "presets", name, i, voices[name], 1.0, i in (1, 7, 10, 14)
    blends = json.loads((HERE / "blends.json").read_text())
    for name, (a, b, mix, speed, ids) in blends.items():
        assert {a, b}.isdisjoint(HOLDOUT)
        style = voices[a] * mix + voices[b] * (1 - mix)
        for i in ids:
            yield "blends", name, i, style, speed, True


def main(args):
    session, *_ = teacher.load(args.models, "captain", args.threads)
    with np.load(args.models / "voices-v1.0.bin") as data:
        voices = {k: data[k] for k in data.files if k not in HOLDOUT}
    items = list(teacher.prompts())
    done = 0
    for i, (group, name, index, style, speed, precise) in enumerate(jobs(voices)):
        if i % args.stride != args.offset:
            continue
        directory = Path(group)
        directory.mkdir(exist_ok=True)
        path = directory / f"{name}__{index:04d}.npz"
        if path.exists():
            continue
        result = teacher.predict(items[index], session, style, speed)
        raw = io.BytesIO()
        np.savez(raw, **result)
        raw.seek(0)
        p, d, y = extract(raw)
        profile = fingerprint(result["w"], precise)
        tmp = path.with_suffix(".tmp.npz")
        np.savez(tmp, p=p, d=d, y=y.astype("f2"), profile=profile)
        tmp.replace(path)
        done += 1
        if done % 20 == 0 or done == 1:
            print(done, path, flush=True)
        if args.smoke:
            return
    for src, name in [("captain", "jasper"), ("ada", "ada")]:
        rows = {}
        for i in range(24):
            path = Path(src) / f"wav/{i:04d}.npz"
            with np.load(path) as u:
                x = resample_poly(u["w"].astype("d"), 2, 3)
                rows[f"{name}__{i:04d}"] = targets(x, 0)[1]
        np.savez(Path(src) / "references.npz", **rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--stride", type=int, default=1)
    parser.add_argument("--smoke", action="store_true")
    main(parser.parse_args())
