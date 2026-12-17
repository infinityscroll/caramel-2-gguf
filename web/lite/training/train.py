"""Fit the phoneme-to-cepstrum network with MLX on Apple Silicon."""

import argparse
import itertools
import time
from pathlib import Path

import mlx.core as mx
import mlx.optimizers as opt
import numpy as np
from mlx import nn
from mlx.utils import tree_flatten

MAXTOK = 80
MAXFRAME = 576
CTX = 128
MID = 160
FRAME = 96
WINDOW = 128
BATCH = 24


def phone_positions(n, end):
    i = np.arange(n)
    return np.stack(
        [
            np.minimum(i / 12, 1),
            np.minimum((n - 1 - i) / 12, 1),
            i / n,
            np.full(n, end == 7),
            np.full(n, end == 8),
        ],
        axis=-1,
    ).astype("f")


def frame_positions(owner, d):
    start = np.cumsum(d) - d
    a = np.arange(len(owner)) - start[owner]
    length = d[owner]
    b = length - a - 1
    r = (a + 0.5) / length
    return np.stack(
        [
            r,
            1 - r,
            np.sin(np.pi * r),
            np.log1p(length) / 3,
            np.exp(-a),
            np.exp(-b),
            np.exp(-a / 4),
            np.exp(-b / 4),
        ],
        axis=-1,
    ).astype("f")


def load(path, count):
    files = sorted(Path(path).glob("*.npz"))[:count]
    if len(files) != count:
        raise ValueError(f"Need {count} label batches in {path}")
    data = []
    for f in files:
        with np.load(f) as example:
            p, d, y = example["p"], example["d"], example["y"]
        starts = np.r_[np.flatnonzero(p == 1), len(p)]
        first = 0
        for a, b in itertools.pairwise(starts):
            n = int(np.sum(d[a:b]))
            if n <= MAXFRAME and b - a <= MAXTOK:
                data.append((p[a:b], d[a:b], y[first : first + n]))
            first += n
    # Fit log magnitude at half-bin frequencies. The build folds the inverse
    # cosine transform into the final affine layer for cheap JS inference.
    projection = np.cos(np.arange(96)[:, None] * np.pi * (np.arange(96) + 0.5)[None, :] / 96).astype("f")
    for _, _, y in data:
        y[:, 5:] = np.clip(np.einsum("ij,jk->ik", y[:, 5:].astype("f"), projection), -10.8, 3.0)
    samples = np.vstack([x[2] for x in data[:200]]).astype("f")
    mean = samples.mean(0)
    std = samples.std(0).clip(0.01)
    std[5:] = 2.0
    n = len(data)
    tok = np.zeros((n, MAXTOK), np.int32)
    cond = np.zeros((n, MAXTOK, 5), "f")
    dur = np.zeros((n, MAXTOK), np.float32)
    pos = np.zeros((n, MAXFRAME, 8), np.float16)
    own = np.zeros((n, MAXFRAME), np.int32)
    target = np.zeros((n, MAXFRAME, 101), np.float16)
    lens = np.zeros(n, np.int32)
    for j, (p, d, y) in enumerate(data):
        length = len(p)
        m = len(y)
        tok[j, :length] = p
        dur[j, :length] = d
        cond[j, :length] = phone_positions(length, p[-2])
        owner = np.repeat(np.arange(length), d)
        own[j, :m] = owner
        pos[j, :m] = frame_positions(owner, d)
        target[j, :m] = (y.astype("f") - mean) / std
        lens[j] = m
    print(
        len(tok),
        "utterances",
        lens.sum(),
        "frames",
        round(lens.sum() / 80.0 / 3600, 2),
        "hr",
    )
    return [mx.array(z) for z in (tok, cond, dur, own, pos, target, lens)], mean, std


class Context(nn.Module):
    def __init__(self, k, width):
        super().__init__()
        self.norm = nn.LayerNorm(width)
        self.conv = nn.Conv1d(width, width, k, padding=k // 2)
        self.out = nn.Linear(width, width)

    def __call__(self, x, mask):
        y = self.conv(self.norm(x) * mask)
        return x + self.out(nn.silu(y))


class Voice(nn.Module):
    def __init__(self):
        super().__init__()
        self.embed = nn.Embedding(76, CTX)
        self.stress = nn.Embedding(3, CTX)
        self.features = nn.Linear(5, CTX)
        self.blocks = [Context(k, CTX) for k in (3, 5, 3, 5, 3, 3)]
        self.norm = nn.LayerNorm(CTX)
        self.d1 = nn.Linear(CTX, 48)
        self.d2 = nn.Linear(48, 2)
        self.p1 = nn.Linear(CTX, MID)
        self.p2 = nn.Linear(8, MID)
        self.temporal = nn.Conv1d(MID, FRAME, 3, padding=1)
        self.layers = [Context(k, FRAME) for k in (3, 5, 3)]
        self.norm2 = nn.LayerNorm(FRAME)
        self.hidden = nn.Linear(FRAME, FRAME)
        self.out = nn.Linear(FRAME, 101)

    def __call__(self, p, c, owner, phase, valid):
        h = self.embed(p % 76) + 0.38 * self.stress(p // 76) + self.features(c)
        mask = (p > 0)[..., None]
        for layer in self.blocks:
            h = layer(h, mask)
        h = self.norm(h)
        dur = self.d2(nn.silu(self.d1(h)))
        x = mx.take_along_axis(self.p1(h), owner[..., None], axis=1) + self.p2(phase)
        x = self.temporal(nn.silu(x) * valid[..., None])
        for layer in self.layers:
            x = layer(x, valid[..., None])
        x = self.norm2(x)
        x = x + nn.silu(self.hidden(x))
        return dur, self.out(x)


def weights():
    w = np.ones(101, "f")
    w[:5] = [4.0, 6.0, 0.45, 0.45, 0.45]
    w[5:37] = 2.75
    w[37:65] = 1.35
    w[65:] = 0.58
    return mx.array(w / w.mean())


def batch(data, ids, offset):
    p, c, d, own, x, y, lens = data
    ns = lens[ids]
    k = mx.maximum(ns - WINDOW, 0)
    at = (k * offset).astype(mx.int32)[:, None] + mx.arange(WINDOW)[None]
    valid = at < ns[:, None]
    index = (ids[:, None], at)
    return (
        p[ids],
        c[ids],
        d[ids],
        own[index],
        x[index].astype(mx.float32),
        y[index].astype(mx.float32),
        valid,
    )


def train(args):
    mx.random.seed(1234)
    data, mean, std = load(args.data, args.count)
    n = len(data[0])
    w = weights()

    model = Voice()
    optimizer = opt.AdamW(
        learning_rate=opt.cosine_decay(0.0010, args.steps, end=0.000075),
        weight_decay=0.001,
    )
    print(sum(v.size for k, v in tree_flatten(model.parameters())), "parameters")

    def loss(model, p, c, d, owner, phase, y, valid):
        duration, a = model(p, c, owner, phase, valid)
        duration_error = duration[..., 0] - (mx.log1p(d) - 2.0) / 0.6
        present = nn.losses.binary_cross_entropy(
            duration[..., 1],
            (d > 0).astype(mx.float32),
            with_logits=True,
            reduction="none",
        )
        dl = mx.sum(mx.sqrt(duration_error**2 + 0.02) * (d > 0) + 0.4 * present * (p > 0)) / mx.sum(p > 0)
        res = a - y
        errors = mx.sqrt(res**2 + 0.01) * w
        spec = mx.abs(res[..., 6:] - res[..., 5:-1])
        keep = valid & (mx.arange(WINDOW)[None, :] >= 6) & (mx.arange(WINDOW)[None, :] < WINDOW - 6)
        al = mx.sum(errors * keep[..., None]) / mx.sum(keep) / 101
        sl = mx.sum(spec * keep[..., None]) / mx.sum(keep) / 95
        # Preserve formant transitions across adjacent frames.
        temporal = mx.abs(res[:, 1:, 5:] - res[:, :-1, 5:])
        tl = mx.sum(temporal * keep[:, 1:, None]) / mx.sum(keep) / 96
        return al + 0.15 * dl + 0.42 * sl + 0.2 * tl, al, dl, sl, tl

    gradients = nn.value_and_grad(model, loss)
    state = [model.state, optimizer.state]
    from functools import partial

    @partial(mx.compile, inputs=state, outputs=state)
    def step(*values):
        metrics, g = gradients(model, *values)
        optimizer.update(model, g)
        return mx.stack(metrics)

    mx.eval(data, state)
    vbatch = batch(data, mx.arange(BATCH), mx.ones(BATCH) * 0.35)
    start = time.monotonic()
    acc = 0.0
    for i in range(1, args.steps + 1):
        ids = mx.random.randint(BATCH, n, shape=(BATCH,))
        inputs = batch(data, ids, mx.random.uniform(shape=(BATCH,)))
        metrics = step(*inputs)
        acc = acc + metrics
        mx.eval(state, acc)
        if i % 100 == 0 or i == 1:
            check = mx.stack(loss(model, *vbatch))
            print(
                i,
                round(time.monotonic() - start, 1),
                "train",
                np.round(np.array(acc) / (1 if i == 1 else 100), 4),
                "valid",
                np.round(np.array(check), 4),
                flush=True,
            )
            acc = 0.0
            if i % 500 == 0 or i == 100 or i == args.steps:
                params = dict(tree_flatten(model.parameters()))
                values = {k: np.array(v) for k, v in params.items()}
                phones = values["embed.weight"]
                stress = values.pop("stress.weight")
                values["embed.weight"] = np.vstack([phones + 0.38 * v for v in stress])
                inv = np.cos(np.arange(96)[:, None] * np.pi * (np.arange(96) + 0.5)[None, :] / 96).astype(
                    "f"
                ) * (2.0 / 96)
                inv[0] *= 0.5
                for key in ("out.weight", "out.bias"):
                    m = values[key]
                    m[5:] = np.einsum("ij,j...->i...", inv, m[5:])
                final_mean = mean.copy()
                final_mean[5:] = np.einsum("ij,j->i", inv, mean[5:])
                np.savez(args.out, mean=final_mean, std=std, **values)
    print("done", time.monotonic() - start)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--data", default="labels")
    p.add_argument("--out", default="captain.npz")
    p.add_argument("--count", type=int, default=28)
    p.add_argument("--steps", type=int, default=6500)
    train(p.parse_args())
