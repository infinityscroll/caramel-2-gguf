#!/usr/bin/env python3
"""Copy the full release projector and turn off only the fitted fusion correction.

Supply the result to a stock server with the original backbone. This is a
diagnostic control, never a distributable checkpoint. It intentionally keeps
the metadata bytes of the source. Do not mix this file into your model cache.
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import sys
from pathlib import Path

import gguf
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bake


def disable(source, destination):
    _, size, digest = bake.WEIGHTS[1]
    if not bake.verified(source, size, digest):
        raise ValueError("Use the original full release mmproj listed in weights.json")
    projector = bake.Model(source, "clip")
    target = projector.tensors[bake.FUSION]
    if target.tensor_type != bake.Q.F16:
        raise ValueError("Expected an F16 fusion matrix.")
    before = projector(bake.ORIGINAL)
    after = projector(bake.FUSION)
    width = before.shape[1] // 2
    if not np.array_equal(before[:, width:].astype("f2"), after[:, width:]):
        raise ValueError("Unexpected change to the audio half")
    weights = gguf.quants.quantize(before, target.tensor_type).tobytes()
    if len(weights) != target.n_bytes:
        raise ValueError("Incompatible tensor size.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with source.open("rb") as src, destination.open("xb") as dst:
        shutil.copyfileobj(src, dst, 1 << 20)
        dst.seek(target.data_offset)
        dst.write(weights)
    check = bake.Model(destination, "clip")
    for key, tensor in projector.tensors.items():
        if key != bake.FUSION and not np.array_equal(tensor.data, check.tensors[key].data):
            raise ValueError(f"Unintended change to {key}")
    if not np.array_equal(check(bake.FUSION), before.astype("f2")):
        raise ValueError("Restoration failed")
    with destination.open("rb") as f:
        print(hashlib.file_digest(f, "sha256").hexdigest(), destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("projector", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    disable(args.projector, args.output)
