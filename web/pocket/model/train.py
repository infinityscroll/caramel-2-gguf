"""Fit the phoneme-to-cepstrum network with MLX on Apple Silicon."""

import argparse
import time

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


def load(path):
    from dataset import gather, pitch_scale, styles

    raw, boundary, base_end = gather(path)
    print("split", boundary, base_end, len(raw))
    refs, center, avg, scale = styles(raw)
    data = [(p, d, y) for _, p, d, y in raw]
    for i, (_, _, y) in enumerate(data):
        y[:, 0] = (y[:, 0] - center[i, 0]) / pitch_scale(center[i, 1])
    # Fit log magnitude at half-bin frequencies. The build folds the inverse
    # cosine transform into the final affine layer for cheap JS inference.
    projection = np.cos(np.arange(96)[:, None] * np.pi * (np.arange(96) + 0.5)[None, :] / 96).astype("f")
    for _, _, y in data:
        y[:, 5:] = np.clip(np.einsum("ij,jk->ik", y[:, 5:].astype("f"), projection), -10.8, 3.0)
    samples = np.vstack([x[2] for x in data[::10]]).astype("f")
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
    return (
        [mx.array(z) for z in (tok, cond, dur, own, pos, target, lens, refs)],
        mean,
        std,
        boundary,
        base_end,
        avg,
        scale,
    )


class Context(nn.Module):
    def __init__(self, k, width):
        super().__init__()
        self.norm = nn.LayerNorm(width)
        self.conv = nn.Conv1d(width, width, k, padding=k // 2)
        self.out = nn.Linear(width, width)

    def __call__(self, x, mask, style=None):
        y = self.norm(x)
        if style is not None:
            y = y * (1 + style[:, 0, None, :]) + style[:, 1, None, :]
        y = self.conv(y * mask)
        return x + self.out(nn.silu(y))


class Voice(nn.Module):
    def __init__(self):
        super().__init__()
        self.embed = nn.Embedding(76, CTX)
        self.stress = nn.Embedding(3, CTX)
        self.features = nn.Linear(5, CTX)
        self.voice1 = nn.Linear(88, 96)
        self.voice2 = nn.Linear(96, 2 * (4 * CTX + 4 * FRAME))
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

    def __call__(self, p, c, owner, phase, valid, reference):
        v = self.voice2(nn.silu(self.voice1(reference))) * 0.35
        style = v[:, : 8 * CTX].reshape((-1, 4, 2, CTX))
        frame = v[:, 8 * CTX :].reshape((-1, 4, 2, FRAME))
        h = self.embed(p % 76) + 0.38 * self.stress(p // 76) + self.features(c)
        mask = (p > 0)[..., None]
        for i, layer in enumerate(self.blocks):
            h = layer(h, mask, style[:, i - 3] if i >= 3 else None)
        style = style[:, 3]
        h = self.norm(h) * (1 + style[:, 0, None, :]) + style[:, 1, None, :]
        dur = self.d2(nn.silu(self.d1(h)))
        x = mx.take_along_axis(self.p1(h), owner[..., None], axis=1) + self.p2(phase)
        x = self.temporal(nn.silu(x) * valid[..., None])
        for i, layer in enumerate(self.layers):
            x = layer(x, valid[..., None], frame[:, i])
        x = self.norm2(x) * (1 + frame[:, 3, 0, None, :]) + frame[:, 3, 1, None, :]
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
    p, c, d, own, x, y, lens, refs = data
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
        refs[ids, mx.random.randint(0, 8, shape=ids.shape)],
        mx.random.randint(0, 8, shape=ids.shape),  # Preserves the random stream used for this checkpoint.
    )


def train(args):
    mx.random.seed(1234)
    data, mean, std, boundary, base_end, avg, scale = load(args.data)
    from dataset import spectral_prior

    prior = spectral_prior() * 0.65
    np.savez(args.out + ".style.npz", avg=avg, scale=scale, prior=prior)
    mu = mx.array(avg)
    ratio = mx.array(scale)
    adjust = mx.array(prior)
    n = len(data[0])
    w = weights()

    dct = np.cos(np.pi * (np.arange(64)[:, None] + 0.5) * np.arange(1, 33)[None, :] / 64) / 16
    dct /= np.maximum(0.055, 1.0 / scale[8:40])
    dct = mx.array(dct.astype("f"))
    model = Voice()
    optimizer = opt.AdamW(
        learning_rate=opt.cosine_decay(0.00096, args.steps, end=0.000045),
        weight_decay=0.001,
    )
    print(sum(v.size for k, v in tree_flatten(model.parameters())), "parameters")

    def loss(model, p, c, d, owner, phase, y, valid, reference, aug):
        x = reference - mu
        z = mx.clip(x * ratio, -3.5, 3.5)
        duration, a = model(p, c, owner, phase, valid, z)
        shifted = y[..., 5:]
        baseline = mx.clip(x @ adjust, -0.95, 0.95)
        y = mx.concatenate([y[..., :5], shifted - 0.5 * baseline[:, None, :]], axis=-1)
        duration_error = duration[..., 0] - (mx.log1p(d) - 2.0) / 0.6
        present = nn.losses.binary_cross_entropy(
            duration[..., 1],
            (d > 0).astype(mx.float32),
            with_logits=True,
            reduction="none",
        )
        dl = mx.sum(mx.sqrt(duration_error**2 + 0.02) * (d > 0) + 0.4 * present * (p > 0)) / mx.sum(p > 0)
        res = a - y
        errors = mx.sqrt(res**2 + 0.003) * w
        spec = mx.abs(res[..., 6:] - res[..., 5:-1])
        keep = valid & (mx.arange(WINDOW)[None, :] >= 6) & (mx.arange(WINDOW)[None, :] < WINDOW - 6)
        al = mx.sum(errors * keep[..., None]) / mx.sum(keep) / 101
        sl = mx.sum(spec * keep[..., None]) / mx.sum(keep) / 95
        # Preserve formant transitions across adjacent frames.
        temporal = mx.abs(res[:, 1:, 5:] - res[:, :-1, 5:])
        tl = mx.sum(temporal * keep[:, 1:, None]) / mx.sum(keep) / 96
        mask = (keep & (y[..., 1] > 0))[..., None]
        center = mx.sum(res[..., 5:] * mask, axis=1) / mx.maximum(1, mx.sum(mask, axis=1))
        tone = mx.mean(mx.abs(center))

        # Preserve the per-band dynamic range of the voiced spectral envelope.
        def moments(frames):
            n = mx.maximum(1, mx.sum(mask, axis=1, keepdims=True))
            center = mx.sum(frames * mask, axis=1, keepdims=True) / n
            centered = (frames - center) * mask
            spread = mx.sqrt(0.02 + mx.sum(centered**2, axis=1, keepdims=True) / n)
            return centered, spread

        ca, sa = moments(a[..., 5:69])
        cy, sy = moments(y[..., 5:69])
        spread = mx.mean(mx.abs(sa - sy))
        coherent = mx.sum(mx.abs(ca / sa - cy / sy)) / mx.maximum(1, mx.sum(mask)) / 64
        # Match low-frequency cepstral statistics on voiced frames.
        cp = a[..., 5:69] @ dct
        ct = y[..., 5:69] @ dct
        pmean = mx.sum((cp - ct) * mask, axis=1) / mx.maximum(1, mx.sum(mask, axis=1))
        pp, ps = moments(cp[..., :16])
        pt, ts = moments(ct[..., :16])
        profile = mx.mean(mx.abs(pmean)) + 0.42 * mx.mean(mx.abs(ps - ts))

        # Encourage each speaker's formants to move together as in the
        # synthetic reference. Correlate trajectories across a 50 ms lag.
        def trajectory(frame, spread):
            v = frame / spread
            count = mx.maximum(1, mx.sum(mask, axis=1, keepdims=True))
            return mx.transpose(v, (0, 2, 1)) @ v / count, mx.transpose(v[:, 4:], (0, 2, 1)) @ v[:, :-4] / count

        g1, m1 = trajectory(pp, ps)
        g2, m2 = trajectory(pt, ts)
        variation = mx.mean(mx.abs(g1 - g2)) + 0.65 * mx.mean(mx.abs(m1 - m2))
        # Limit over-smoothing between adjacent phonemes while allowing
        # jitter between two neighboring frames of the teacher's noise.
        dynamics = mx.abs(res[:, 4:, 5:53] - res[:, :-4, 5:53])
        modulation = mx.sum(dynamics * keep[:, 4:, None]) / mx.sum(keep) / 48
        return (
            0.064 * profile
            + al
            + 0.17 * dl
            + 0.42 * sl
            + 0.11 * tl
            + 0.11 * modulation
            + 0.19 * tone
            + 0.19 * spread
            + 0.075 * coherent
            + 0.14 * variation,
            al,
            dl,
            spread,
            variation,
        )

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
        ids = mx.concatenate(
            [
                mx.random.randint(BATCH, boundary, shape=(8,)),
                mx.random.randint(boundary, base_end, shape=(9,)),
                mx.random.randint(base_end, n, shape=(7,)),
            ]
        )
        inputs = batch(data, ids, mx.random.uniform(shape=(BATCH,)))
        metrics = step(*inputs)
        acc = acc + metrics
        mx.eval(state, acc)
        if i % 100 == 0 or i == 1 or i == args.steps:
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
            if i % 1000 == 0 or i == args.steps:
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
    print("done", time.monotonic() - start, "peak MB", mx.get_peak_memory() / 1e6)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--data", default="presets")
    p.add_argument("--out", default="pocket.npz")
    p.add_argument("--steps", type=int, default=15000)
    train(p.parse_args())
