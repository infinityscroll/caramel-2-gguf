"""Build the single-file offline voice from the student and pronunciation data."""

import argparse
import base64
import json
from pathlib import Path

import numpy as np
from src.kernels import projection
from src.lexicon import lex

HERE = Path(__file__).resolve().parent
MODEL = HERE / "model"
SRC = HERE / "src"


def pack_weights(source):
    layout = []
    data = bytearray()
    for key, v in sorted(np.load(source).items()):
        while len(data) % 4:
            data.append(0)
        if v.ndim == 1:
            layout.append([key, len(data), len(v), 0])
            data += v.astype("<f4").tobytes()
        else:
            m = v.reshape(len(v), -1)
            layout.append([key, len(data), *m.shape])
            scale = np.maximum(1e-8, np.max(np.abs(m), axis=1) / 127)
            data += scale.astype("<f4").tobytes()
            data += np.rint(m / scale[:, None]).astype(np.int8).tobytes()
    return layout, base64.b64encode(data).decode("ascii")


def build(weights, target):
    layout = json.loads((MODEL / "layout.json").read_text())
    if weights.suffix == ".npz":
        actual, data = pack_weights(weights)
        if actual != layout:
            raise ValueError("Unexpected student architecture")
        raw = base64.b64decode(data)
    else:
        raw = weights.read_bytes()
        data = base64.b64encode(raw).decode("ascii")
    if len(raw) != 745776:
        raise ValueError("Expected exactly 745776 bytes")
    target.parent.mkdir(parents=True, exist_ok=True)
    s = (
        (SRC / "network.js")
        .read_text(encoding="ascii")
        .replace("/*LAYOUT*/", json.dumps(layout))
        .replace("/*SIZE*/", str(len(raw)))
    )
    i = s.index("/*BEGIN PROJECT*/")
    j = s.index("/*END PROJECT*/") + len("/*END PROJECT*/")
    s = s[:i] + projection() + s[j:]
    s += "\n" + (SRC / "dsp.js").read_text(encoding="ascii") + "\n"
    s += lex((SRC / "front.js").read_text(encoding="ascii"), MODEL)
    if target.with_suffix(".bin").resolve() != weights.resolve():
        target.with_suffix(".bin").write_bytes(raw)
    target.with_suffix(".js").write_text(s.replace("/*BINARY*/", json.dumps(data)), encoding="ascii")
    target.with_name("decoder.js").write_text(s.replace("/*BINARY*/", "null"), encoding="ascii")
    print("Embedded model", len(raw), "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights", type=Path, default=HERE / "captain.bin")
    parser.add_argument("--out", type=Path, default=HERE / "captain.js")
    args = parser.parse_args()
    build(args.weights, args.out)
