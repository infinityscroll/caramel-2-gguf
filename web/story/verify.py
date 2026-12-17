"""Optional independent CPU comparison against Privoid FP32. No Torch, no internet."""

import argparse
import hashlib
import json
import struct
import subprocess
from pathlib import Path

import numpy as np
from sentencepiece import SentencePieceProcessor

PROMPTS = [
    "Once upon a time, there was a little fox named Max.",
    "The little robot woke up under a tree. It could not remember",
    "Lily opened the door and saw a giant red balloon.",
    "On the night before her birthday, Mia heard a knock on the window.",
    "Tom didn't believe his toy car could talk. Then it said,",
    "The old bear found a tiny blue key in the snow.",
]

PROBE = """
import { readFileSync } from 'node:fs';
import { openStory } from '../../docs/live/story/worker.mjs';
const model = await openStory(readFileSync(process.argv[1]));
const requests = JSON.parse(readFileSync(0,'utf8'));
for (const {text,ids} of requests) {
    if (String(model.tokens.encode(text)) !== String(ids))
        throw Error('Unexpected tokenizer IDs for ' + text);
    for (const [i,id] of ids.entries()) {
        const logits = model.step(id, i);
        process.stdout.write(Buffer.from(new Uint8Array(logits.buffer)));
    }
}
"""


def checked(path, sha):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha:
        raise ValueError(f"SHA-256 mismatch for {path}")
    return data


def reference(raw):
    offset = 8 + struct.unpack("<Q", raw[:8])[0]
    metadata = json.loads(raw[8:offset])

    def weight(name):
        tensor = metadata["model." + name + ".weight"]
        start, end = tensor["data_offsets"]
        return np.frombuffer(raw, "<f4", (end - start) // 4, offset + start).reshape(tensor["shape"])

    def rms(x, gain):
        return x / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + 1e-5) * gain

    # NumPy on Apple Accelerate can raise spurious floating-point flags from
    # matmul. Check the resulting tensors explicitly on every layer.
    @np.errstate(divide="ignore", over="ignore", invalid="ignore")
    def forward(ids):
        n = len(ids)
        x = weight("embed_tokens")[ids].copy()
        angle = np.arange(n)[:, None] * np.power(10000, -np.arange(32) / 32)
        c = np.cos(angle)[:, None, :].astype("f")
        s = np.sin(angle)[:, None, :].astype("f")

        def rotate(t):
            a, b = t[..., :32], t[..., 32:]
            return np.concatenate([a * c - b * s, a * s + b * c], axis=-1)

        for i in range(8):
            prefix = f"layers.{i}."
            h = rms(x, weight(prefix + "input_layernorm"))
            q, k, v = [(h @ weight(prefix + "self_attn." + p + "_proj").T).reshape(n, 8, 64) for p in "qkv"]
            scores = np.einsum("qhd,khd->hqk", rotate(q), rotate(k)) / 8
            r, col = np.triu_indices(n, 1)
            scores[:, r, col] = -np.inf
            p = np.exp(scores - scores.max(-1, keepdims=True))
            p /= p.sum(-1, keepdims=True)
            hidden = np.einsum("hqk,khd->qhd", p, v).reshape(n, 512)
            x += hidden @ weight(prefix + "self_attn.o_proj").T
            h = rms(x, weight(prefix + "post_attention_layernorm"))
            gate, up = [h @ weight(prefix + "mlp." + p + "_proj").T for p in ("gate", "up")]
            x += ((gate / (1 + np.exp(-gate))) * up) @ weight(prefix + "mlp.down_proj").T
            assert np.isfinite(x).all()
        return rms(x, weight("norm")) @ weight("embed_tokens").T

    return forward


def log_softmax(x):
    x = x.astype("f8") - x.max(axis=-1, keepdims=True)
    return x - np.log(np.exp(x).sum(axis=-1, keepdims=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument(
        "pack", type=Path, nargs="?", default=Path(__file__).resolve().parents[2] / "docs/live/story/story.bin"
    )
    args = parser.parse_args()
    tok = checked(
        args.sources / "tokenizer.model",
        "feb89bf92c9a61620745cd16aad2a19942e666c6427937e66f889fad64bcf658",
    )
    forward = reference(
        checked(
            args.sources / "model.safetensors",
            "863542bff878b8b88b332f0ae010877a6676dc55ff492d3c4f6ea30adbc97c0a",
        )
    )
    processor = SentencePieceProcessor(model_proto=tok)
    cases = [{"text": p, "ids": [1, *processor.encode(p)]} for p in PROMPTS]
    a = np.concatenate([forward(c["ids"]) for c in cases])
    result = subprocess.run(
        ["node", "--input-type=module", "-e", PROBE, str(args.pack.resolve())],
        input=json.dumps(cases).encode(),
        stdout=subprocess.PIPE,
        cwd=Path(__file__).parent,
        check=True,
    )
    b = np.frombuffer(result.stdout, "<f4").reshape(a.shape)
    assert np.isfinite(a).all() and np.isfinite(b).all()
    p, q = log_softmax(a), log_softmax(b)
    kl = (np.exp(p) * (p - q)).sum(axis=-1).mean()
    hits = int((a.argmax(axis=-1) == b.argmax(axis=-1)).sum())
    print(f"Top-1 matches {hits}/{len(a)}, mean KL {kl:.6f} nats")
    assert hits >= 80 and kl < 0.005


if __name__ == "__main__":
    main()
