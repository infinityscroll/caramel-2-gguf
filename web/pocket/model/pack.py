"""Build the standalone numerical adapter and shared acoustic parameters."""

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent


def load_model(path):
    with np.load(path) as f:
        weights = {k: v.copy() for k, v in f.items()}
    with np.load(str(path) + ".style.npz") as f:
        styles = {k: v.copy() for k, v in f.items()}
    return weights, styles


def pack(values):
    data = bytearray()
    for _key, v in sorted(values.items()):
        data += bytes(-len(data) % 4)
        if v.ndim == 1:
            data += v.astype("<f4").tobytes()
        else:
            m = v.reshape(len(v), -1)
            scale = np.maximum(1e-8, np.max(np.abs(m), axis=1) / 127)
            data += scale.astype("<f4").tobytes()
            data += np.rint(m / scale[:, None]).astype(np.int8).tobytes()
    assert len(data) == 745776
    return data


mode = sys.argv[1]
out = Path(sys.argv[2])
out.mkdir(exist_ok=True, parents=True)
model, style = load_model(mode)
base = pack({k: v for k, v in model.items() if not k.startswith("voice")})
layout = {
    name: [i // 4, n] for name, i, n, w in json.loads((HERE.parents[1] / "lite/model/layout.json").read_text())
}
names = [
    "blocks.3.norm",
    "blocks.4.norm",
    "blocks.5.norm",
    "norm",
    "layers.0.norm",
    "layers.1.norm",
    "layers.2.norm",
    "norm2",
]
groups = [[layout[k + ".weight"][0], layout[k + ".bias"][0], layout[k + ".bias"][1]] for k in names]
raw = b"VTP1" + bytes(base)
for x in (
    style["avg"],
    style["scale"],
    style["prior"].T,
    model["voice1.weight"],
    model["voice1.bias"],
    model["voice2.weight"],
    model["voice2.bias"],
):
    raw += x.astype("<f4").tobytes()
code = (HERE / "compiler.js").read_text().replace("/*QUANT*/", (HERE / "codec.js").read_text().rstrip())
code = code.replace("/*CODEC*/", (HERE / "quantizer-v1.json").read_text().strip())
for marker, value in [
    ("SIZE", len(raw)),
    ("LAYERS", groups),
    ("MEAN", layout["mean"][0]),
    ("STD", layout["std"][0]),
]:
    code = code.replace("/*" + marker + "*/", json.dumps(value))
(out / "transfer.js").write_text(code)
(out / "transfer.bin").write_bytes(raw)
print("Packed", len(raw), "bytes")
