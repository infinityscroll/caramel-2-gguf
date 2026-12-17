# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["gguf==0.19.0", "numpy==2.2.6", "scipy>=1.14", "soundfile>=0.13"]
# ///
"""Build a personalized Caramel-2 GGUF pair from a few seconds of authorized speech.

Everything runs locally on CPU. No optimizer, fine-tuning service or runtime fork.
A model can reproduce the speaker. Treat its files like the recording itself.
See docs/method.md for the numerical method and limits.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import struct
import tempfile
import zlib
from pathlib import Path

# Avoid oversubscribing CPUs with dozens of threads on the small matrix multiplies.
for _key in ("OPENBLAS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_key, "4")

import gguf as g  # noqa: E402
import numpy as np  # noqa: E402

Q = g.GGMLQuantizationType
N_VOCAB = 73448
HIDDEN = 2048
AUDIO_START, REF_START, REF_END, BOS = 101, 103, 104, 1
FUSION = "a.gen.fusion.weight"
ORIGINAL = "caramel.original_fusion.weight"
SAMPLE_RATE = 16000
HOP = 2560
TOKEN = "token_embd.weight"


def unpack(tensor, rows=None):
    data = tensor.data if rows is None else tensor.data[rows]
    return g.quants.dequantize(data, tensor.tensor_type).astype(np.float32, copy=False)


class Model:
    def __init__(self, path, architecture):
        self.reader = g.GGUFReader(path)
        self.tensors = {t.name: t for t in self.reader.tensors}
        if self.value("general.architecture") != architecture:
            raise ValueError(f"Expected {architecture} in {path}")
        self.path = Path(path)

    def value(self, key):
        field = self.reader.fields.get(key)
        return field.contents() if field else None

    def __call__(self, key):
        return unpack(self.tensors[key])

    def words(self, ids):
        return unpack(self.tensors[TOKEN], ids)

    def linear(self, name, x):
        return x @ self(name + ".weight").T + self(name + ".bias")


def rms(x, weight):
    return x * (1 / np.sqrt(np.mean(np.square(x), axis=-1, keepdims=True) + 1e-5)) * weight


def transformer(model, x, *, local):
    """Forward pass for just the 12-layer patch encoder or 14-layer causal backbone."""
    batch, length, _ = x.shape
    stem = "a.gen.enc." if local else ""
    factors = model("a.gen.rope_factors" if local else "rope_factors_short.weight")
    omega = (10000.0 ** (-np.arange(64, dtype="f4") / 64)) / factors
    angles = (np.arange(length, dtype="f4")[:, None] * omega)[None, None]
    cs, sn = np.cos(angles), np.sin(angles)
    causal = np.triu(np.full((length, length), -np.inf, dtype="f4"), 1)

    def rotate(t):
        if local:
            a, b = np.split(t, 2, axis=-1)
            return np.concatenate((a * cs - b * sn, a * sn + b * cs), -1)
        a, b = t[..., 0::2], t[..., 1::2]
        return np.stack((a * cs - b * sn, a * sn + b * cs), -1).reshape(t.shape)

    for i in range(12 if local else 14):
        prefix = f"{stem}blk.{i}."

        def weight(part, prefix=prefix):
            return model(prefix + part + ".weight")

        h = rms(x, weight("ln1" if local else "attn_norm"))

        def heads(part, h=h, weight=weight):
            return (h @ weight(part).T).reshape(batch, length, -1, 128).transpose(0, 2, 1, 3)

        q = rotate(heads("attn_q"))
        k = np.repeat(rotate(heads("attn_k")), 8, axis=1)
        v = np.repeat(heads("attn_v"), 8, axis=1)
        scores = (q @ k.swapaxes(-1, -2)) / math.sqrt(128)
        if not local:
            scores += causal
        probs = np.exp(scores - scores.max(axis=-1, keepdims=True))
        probs /= probs.sum(axis=-1, keepdims=True)
        y = (probs @ v).transpose(0, 2, 1, 3).reshape(batch, length, -1)
        x = x + y @ weight("attn_out" if local else "attn_output").T
        h = rms(x, weight("ln2" if local else "ffn_norm"))
        gate = h @ weight("ffn_gate").T
        with np.errstate(over="ignore"):
            gate = gate / (1 + np.exp(-gate))
        x = x + (gate * (h @ weight("ffn_up").T)) @ weight("ffn_down").T
    return rms(x, model("a.gen.enc.post_ln.weight" if local else "output_norm.weight"))


class VoiceCard:
    """Read a legacy pixel print or a Voice.png poster, without running any image code."""

    # Also embedded here so a single download of this script keeps working.
    # The browser reader verifies the same two hashes in web/player/voices.json.
    PRESETS = (
        (
            "captain",
            "479d147b9921d13aaee5a798e41dc22e07d36d3735b49d1173a519c1f0686953",
            "dfafe98871097b3d10a5887d34fc87a87d7e178f8908802db7a9569aaca19cf9",
        ),
        (
            "ada_live",
            "b6fa98fcb8fe561674fe5d8e6d76909b2662374b7f96f8b12b7af13480814780",
            "1345b37fc5fdda8b22c48e8faf3b21d2e98b2453c138b3e0c1487fb1963df772",
        ),
    )

    def _poster(self, data):
        """The two posters carry both a CPU model and the original Q4_0 speaker rows."""
        at, body, picture = 8, None, False
        for index in range(8192):
            if at + 12 > len(data):
                raise ValueError("Truncated PNG.")
            length, kind = struct.unpack_from(">I4s", data, at)
            end = at + 8 + length
            if end + 4 > len(data) or zlib.crc32(data[at + 4 : end]) != struct.unpack_from(">I", data, end)[0]:
                raise ValueError("Corrupt picture or checksum.")
            if index == 0:
                if kind != b"IHDR" or length != 13:
                    raise ValueError("Invalid poster dimensions.")
            elif kind == b"caRM":
                if body is not None or length < 8:
                    raise ValueError("Invalid voice data.")
                body = data[at + 8 : end]
            elif kind == b"IDAT" and length:
                picture = True
            elif kind == b"IEND":
                if length or end + 4 != len(data) or not body or not picture:
                    raise ValueError("Use the original Voice.png file.")
                break
            at = end + 4
        else:
            raise ValueError("Too many PNG chunks.")
        version, profile, cover, count, size, reserved = struct.unpack_from(">BBBBHH", body)
        end = 8 + size + count * 1152
        if (
            version != 1
            or profile >= len(self.PRESETS)
            or cover > 1
            or not 15 <= count <= 77
            or not 1 <= size <= 720
            or reserved
            or len(body) != end + 745776
        ):
            raise ValueError("Unsupported Voice.png version or data layout.")
        name, expected, model = self.PRESETS[profile]
        rows = body[8 + size : end]
        if hashlib.sha256(rows).hexdigest() != expected or hashlib.sha256(body[end:]).hexdigest() != model:
            raise ValueError("Voice or model checksum mismatch.")
        self.name = name
        self.rows = np.frombuffer(rows, dtype=np.uint8).reshape(count, 1152)

    def __init__(self, path):
        with Path(path).open("rb") as src:
            header = src.read(24)
            poster = header[16:24] == struct.pack(">II", 1200, 1200)
            limit = (16 if poster else 2) * 1024 * 1024
            data = header + src.read(limit - len(header) + 1)
        if len(data) > limit or data[:8] != b"\x89PNG\r\n\x1a\n":
            raise ValueError("Expected a small PNG voice card.")
        if poster:
            self._poster(data)
            return
        at = 8
        chunks = {}
        for expected in (b"IHDR", b"PLTE", b"IDAT", b"IEND"):
            length = int.from_bytes(data[at : at + 4], "big")
            end = at + 8 + length
            if (
                end + 4 > len(data)
                or data[at + 4 : at + 8] != expected
                or zlib.crc32(data[at + 4 : end]) != int.from_bytes(data[end : end + 4], "big")
            ):
                raise ValueError("Use an unmodified PNG exported by Caramel.html.")
            chunks[expected] = data[at + 8 : end]
            at = end + 4
        if (
            at != len(data)
            or chunks[b"IEND"]
            or chunks[b"IHDR"] != struct.pack(">IIBBBBB", 1056, 580, 8, 3, 0, 0, 0)
        ):
            raise ValueError("Invalid card dimensions or format.")
        ink = bytes([v for i in range(16) for v in (8 + 4 * i, 12 + 3 * i, 13 + 2 * i)])
        orange = bytes([v for i in range(16) for v in (192 + 4 * i, 38 + 9 * i, 4 + 6 * i)])
        if not chunks[b"PLTE"].startswith(ink + orange) or len(chunks[b"PLTE"]) != 480:
            raise ValueError("Invalid card colors.")
        size = 1057 * 580
        inflater = zlib.decompressobj()
        try:
            raw = inflater.decompress(chunks[b"IDAT"], size + 1)
        except zlib.error as e:
            raise ValueError("Damaged PNG stream.") from e
        if len(raw) != size or not inflater.eof or inflater.unused_data:
            raise ValueError("Invalid card data length.")
        image = np.frombuffer(raw, dtype=np.uint8).reshape(580, 1057)
        stripe = image[233:425, 49:1009]
        if image[:, 0].any() or stripe.max() >= 32:
            raise ValueError("Unsupported PNG filter or invalid color.")
        pixels = stripe.reshape(192, 80, 12).transpose(1, 0, 2).reshape(80, 2304) & 15
        packed = pixels[:, ::2] | (pixels[:, 1::2] << 4)
        header = packed[0].tobytes()
        n, k = header[24:26]
        if header[:24] != b"CARAMEL136404103ff96fcec" or not 15 <= n <= 77 or not 1 <= k <= 24:
            raise ValueError("Invalid speaker card header.")
        name = header[26 : 26 + k]
        if not re.fullmatch(rb"[a-z][a-z0-9_-]{0,23}", name) or name in (
            b"reference",
            b"ada",
            b"emil",
            b"sage",
        ):
            raise ValueError("Invalid speaker card name.")
        rows = packed[1 + (np.arange(n) * 79 + n - 1) // n]
        if hashlib.sha256(header[:50] + rows.tobytes()).digest() != header[50:82]:
            raise ValueError("Voice card checksum mismatch.")
        scale = rows.view("<u2")[:, ::9] & 0x7FFF
        if (scale > 0x5000).any():
            raise ValueError("Voice card exceeds the supported scale range.")
        self.rows = rows
        self.name = name.decode("ascii")


def read_clip(path):
    import soundfile as sf
    from scipy.signal import resample_poly

    with sf.SoundFile(path) as f:
        if not (8000 <= f.samplerate <= 192000 and 1 <= f.channels <= 8):
            raise ValueError("Use audio at 8–192 kHz with up to eight channels.")
        if not 2 <= len(f) / f.samplerate <= 12:
            raise ValueError("Choose 2–12 seconds of clean speech from one consenting speaker.")
        samples = f.read(dtype="float32", always_2d=True).mean(axis=-1)
        rate = f.samplerate
    if not np.isfinite(samples).all() or np.abs(samples).max() > 4:
        raise ValueError("Audio is out of range.")
    if np.mean(samples**2) < 1e-7:
        raise ValueError("The recording is silent or too quiet.")
    divisor = math.gcd(rate, SAMPLE_RATE)
    return resample_poly(samples, SAMPLE_RATE // divisor, rate // divisor).astype("f4")


def audio_latents(model, samples):
    """Encode padded PCM with the causal VoxCPM2 AudioVAE mean encoder."""

    def conv(x, name, stride=1, dilation=1):
        w = model(name + ".weight")
        b = model(name + ".bias")
        out_channels, channels, width = w.shape
        if width == 1:
            return x @ w[:, :, 0].T + b
        size = 1 + (width - 1) * dilation
        padded = np.pad(x, ((size - stride, 0), (0, 0)))
        if channels == 1 and x.shape[1] > 1:
            # Accumulate the depthwise taps separately to bound peak memory.
            y = np.zeros_like(x)
            for j in range(width):
                y += padded[dilation * j : dilation * j + len(x)] * w[:, 0, j]
            return y + b
        windows = np.lib.stride_tricks.sliding_window_view(padded, size, axis=0)
        patches = windows[::stride, :, ::dilation].reshape(-1, width * channels)
        return patches @ w.reshape(out_channels, -1).T + b

    def snake(x, name):
        return x + np.sin(x * model(name + ".alpha")) ** 2 * model(name + ".beta")

    x = np.pad(samples, (0, -len(samples) % HOP))[:, None]
    x = conv(x, "a.vae.enc.conv_in")
    for i, stride in enumerate((2, 5, 8, 8)):
        layer = f"a.vae.enc.blk.{i}"
        for j, dilation in enumerate((1, 3, 9)):
            res = f"{layer}.res.{j}"
            h = conv(snake(x, res + ".snake1"), res + ".conv1", dilation=dilation)
            x = x + conv(snake(h, res + ".snake2"), res + ".conv2")
        x = conv(snake(x, layer + ".snake"), layer + ".down", stride=stride)
    return conv(x, "a.vae.enc.fc_mu").reshape(-1, 4, 64)


def encode(model, samples):
    patches = audio_latents(model, samples)
    h = model.linear("a.gen.enc.in_proj", patches)
    cls = np.broadcast_to(model("a.gen.enc.special_token"), (len(h), 1, h.shape[-1]))
    states = transformer(model, np.concatenate([cls, h], axis=1), local=True)
    return model.linear("a.gen.enc_to_lm", states[:, 0])


# Public calibration phrases, tokenized once so baking requires no tokenizer
# files. Each ends with Caramel's audio-start ID. None is spoken at runtime.
CALIBRATION = [
    # Please give me a moment while I check.
    [5964, 3402, 1664, 1348, 6068, 2596, 1417, 3193, 72, 101],
    # The first time I saw the ocean, I was seven years old.
    [1507, 1933, 1817, 1417, 7640, 1358, 18605, 59342, 1417, 1523, 8064, 2243, 3233, 72, 101],
    # Do you have an appointment with us today?
    [4498, 1449, 1580, 1458, 15120, 1450, 1531, 3911, 74, 101],
    # Turn left at the next light, then keep going for half a mile.
    [16022, 3428, 1510, 1358, 3070, 3378, 59342, 2110, 3386, 3220, 1421, 5047, 1348, 17554, 72, 101],
    # I never expected to see you here.
    [1417, 3946, 5051, 1385, 2198, 1449, 2438, 72, 101],
    # She picked up the phone and started to laugh.
    [3308, 10342, 1712, 1358, 6236, 1384, 4603, 1385, 20879, 72, 101],
    # Once upon a time, a rabbit lived near the edge of the forest.
    [11152, 6138, 1348, 1817, 59342, 1348, 26117, 13322, 3679, 1358, 8793, 1379, 1358, 11417, 72, 101],
    # Our experiments suggest a different explanation.
    [3804, 8265, 3376, 1348, 2223, 15516, 72, 101],
    # The value of the function is always positive.
    [1507, 2345, 1379, 1358, 1914, 1410, 3410, 4433, 72, 101],
    # Ready when you are!
    [41726, 1882, 1449, 1502, 73, 101],
    # Thank you for your patience.
    [9295, 1449, 1421, 1615, 37789, 72, 101],
    # Here is the latest report.
    [5792, 1410, 1358, 5917, 2650, 72, 101],
    # My name is John and I am here to help.
    [4162, 2258, 1410, 4801, 1384, 1417, 1891, 2438, 1385, 2111, 72, 101],
    # After lunch, he dropped the keys into the blue bowl.
    [4720, 16215, 59342, 1544, 16432, 1358, 11931, 1951, 1358, 8055, 18390, 72, 101],
    # Every seat in the theater was empty.
    [9411, 11372, 1377, 1358, 26020, 1523, 9077, 72, 101],
    # If it rains tomorrow, we can stay at home.
    [2442, 1476, 1488, 2521, 16903, 59342, 1554, 1571, 5671, 1510, 2697, 72, 101],
    # It was a bright and cold morning in the middle of winter.
    [1826, 1523, 1348, 11773, 1384, 10235, 7872, 1377, 1358, 7536, 1379, 11397, 72, 101],
    # We noticed a problem with the network connection.
    [1874, 14619, 1348, 2905, 1450, 1358, 3621, 7324, 72, 101],
    # Why did you choose that particular color?
    [9617, 2579, 1449, 5893, 1457, 3825, 4351, 74, 101],
    # Welcome to the next episode of the show.
    [27841, 1385, 1358, 3070, 11816, 1379, 1358, 2087, 72, 101],
    # There is no reason to hurry.
    [2972, 1410, 1919, 4702, 1385, 17438, 1687, 72, 101],
    # Let us know if you have any questions.
    [2965, 1531, 2127, 1796, 1449, 1580, 1842, 4483, 72, 101],
    # Cold air filled the room as a young woman opened the window.
    [30610, 3827, 12179, 1358, 4738, 1467, 1348, 4539, 7664, 8354, 1358, 7047, 72, 101],
    # I can set a timer for thirty minutes.
    [1417, 1571, 1899, 1348, 25039, 1421, 28137, 4760, 72, 101],
    # Two black birds sat on the roof.
    [7753, 5118, 17762, 4575, 1432, 1358, 12130, 72, 101],
    # Today we will learn how to bake a loaf of bread.
    [13393, 1554, 1601, 4338, 1980, 1385, 48149, 1348, 3933, 2978, 1379, 16565, 72, 101],
    # Hello!
    [21045, 73, 101],
    # Come in.
    [21997, 1377, 72, 101],
    # Don't worry about it.
    [7063, 59361, 59323, 13290, 1835, 1476, 72, 101],
    # Good evening, everyone.
    [9158, 11970, 59342, 6369, 72, 101],
    # Is this your first visit?
    [2899, 1536, 1615, 1933, 4318, 74, 101],
    # Just like that.
    [6078, 1972, 1457, 72, 101],
    # It is time to begin.
    [1826, 1410, 1817, 1385, 4848, 72, 101],
    # The password has been changed.
    [1507, 8788, 1649, 1843, 6847, 72, 101],
    # He had been waiting all afternoon.
    [2063, 2003, 1843, 11072, 1645, 14978, 72, 101],
    # That sounds wonderful.
    [4441, 11771, 10701, 72, 101],
    # I have a better idea.
    [1417, 1580, 1348, 3162, 5010, 72, 101],
    # The answer is six.
    [1507, 3978, 1410, 4746, 72, 101],
    # Let's try that again.
    [2965, 59361, 59328, 3079, 1457, 2517, 72, 101],
    # The report is ready for review.
    [1507, 2650, 1410, 6436, 1421, 3527, 72, 101],
    # (soft and gentle)Close your eyes.
    [1426, 4792, 1384, 23776, 59347, 16393, 1615, 9446, 72, 101],
    # (cheerful and excited)Well, look who it is!
    [1426, 5636, 1349, 2285, 1384, 11643, 59347, 32364, 59342, 2193, 1872, 1476, 1410, 73, 101],
    # All right.<p:500>Better now?
    [3030, 2352, 72, 73443, 27633, 2336, 74, 101],
    # First the red, then the green, then the blue.
    [6212, 1358, 4427, 59342, 2110, 1358, 7262, 59342, 2110, 1358, 8055, 72, 101],
    # A round of applause for our team!
    [1420, 5464, 1379, 16723, 2115, 1421, 1807, 2840, 73, 101],
    # Which one did you like best?
    [10363, 1745, 2579, 1449, 1972, 2558, 74, 101],
    # Read the document carefully.
    [8167, 1358, 3986, 15563, 72, 101],
    # It's almost time to go.
    [1826, 59361, 59328, 5738, 1817, 1385, 1717, 72, 101],
]


def contexts(model, prefixes, texts):
    """Get two disjoint sets of hidden states from a single batched forward pass."""
    width = max(map(len, prefixes)) + max(map(len, texts))
    inp = np.zeros((len(texts), width, HIDDEN), dtype="f4")
    windows = []
    for i, ids in enumerate(texts):
        prefix = prefixes[i % len(prefixes)]
        if i % 6 == 5:
            prefix = model.words([BOS])  # plain text
        end = len(prefix) + len(ids)
        inp[i, : len(prefix)] = prefix
        inp[i, len(prefix) : end] = model.words(ids)
        windows.append((len(prefix), end))
    out = transformer(model, inp, local=False)
    speech = np.vstack([out[i, 1 : len(rows) - 1] for i, rows in enumerate(prefixes)])
    text = np.vstack(
        [np.vstack([row[:1], row[max(0, n - 1) : end]]) for row, (n, end) in zip(out, windows, strict=True)]
    )
    return speech, text


def adapt(model, h, x, text, epsilon, ridge):
    """Fit the text half of the fusion matrix while preserving the audio path."""
    base = model(ORIGINAL) if ORIGINAL in model.tensors else model(FUSION)
    wh, wx = np.split(base, 2, axis=1)
    # Real voice rows use W_h FSQ(h) + W_x x. The text path only receives h.
    # Fit the difference on the preset rows, preserving the existing bias.
    quant = np.round(np.tanh(model.linear("a.gen.fsq.in", h)) * 9) / 9
    fsq = model.linear("a.gen.fsq.out", quant)
    target = fsq @ wh.T + x @ wx.T
    delta = target - h @ wh.T

    # Every future generated patch is in the affine image of FSQ. Protect
    # its entire span, including its bias, rather than a sample of patches.
    space = np.column_stack([model("a.gen.fsq.out.weight"), model("a.gen.fsq.out.bias")])
    basis = np.linalg.qr(space.astype("f8"), mode="reduced")[0]

    def complement(a):
        return a - (a @ basis) @ basis.T

    # A regularized least-squares edit. Penalize movement on ordinary text
    # according to its empirical second moment in the remaining subspace.
    k, t = complement(h), complement(text)
    moment = t.T @ t / len(t) + epsilon * np.eye(HIDDEN)
    dual = epsilon * complement(np.linalg.solve(moment, k.T).T)
    coeff = np.linalg.solve(dual @ k.T + ridge * np.eye(len(k)), dual)
    edit = delta.T @ coeff
    result = np.hstack([wh + edit, wx]).astype("f4")
    if not np.isfinite(result).all():
        raise ValueError("Unstable voice fit. Try a clearer or shorter recording.")
    return result


def assemble(backbone, projector, voices, epsilon, ridge):
    """Prepare virtual embeddings and the corrected fusion projection."""
    emb_type = backbone.tensors[TOKEN].tensor_type
    boundaries = backbone.words([REF_START, REF_END])
    lengths = {}
    packed, rows = [], []
    for name, wav in voices.items():
        if isinstance(wav, VoiceCard):
            if emb_type != Q.Q4_0 or backbone.value("caramel.pair_id") != "36404103ff96fcec":
                raise ValueError("PNG imports require the original Q4_0 model pair.")
            print(f"Using the encoded rows of {wav.name} as {name}", flush=True)
            data = wav.rows
        else:
            print(f"Encoding {name}", flush=True)
            states = encode(projector, wav)
            prefix = np.vstack([boundaries[:1], states, boundaries[1:]])
            data = g.quants.quantize(prefix, emb_type)
        packed.append(data)
        rows.append(g.quants.dequantize(data, emb_type).astype("f4"))
        lengths[name] = len(data)
    print("Fitting the speaker rows and protecting text and generated audio", flush=True)
    h, text = contexts(backbone, rows, CALIBRATION)
    x = np.vstack([prefix[1:-1] for prefix in rows])
    fusion = adapt(projector, h, x, text, epsilon, ridge)
    return lengths, np.vstack(packed), fusion


def template(lengths, slim=False):
    """The CLI and server both render tokenizer.chat_template.tts."""
    pieces, parts = [], []
    for i, (name, length) in enumerate(lengths.items()):
        clause = ("if" if i == 0 else "elif") + " voice == '" + name + "'"
        if i == 0:
            clause += " or voice == ''"
        tokens = [f"<|caramel_{name}_{k}|>" for k in range(length)]
        parts.append("{% " + clause + " %}" + "".join(tokens))
        pieces.extend(tokens)
    if not slim:
        parts.append("{% elif voice == 'reference' %}")
    # Clients sometimes send a fixed voice identifier. Fall back to the first
    # preset instead of asking the model to generate without any speaker.
    parts.append("{% else %}" + parts[0].split("%}", 1)[1] + "{% endif %}")
    parts.append("{{ messages[0]['content'] }}")
    return pieces, "".join(parts)


def copy_metadata(model, writer, skip):
    for key, field in model.reader.fields.items():
        if key.startswith(("GGUF.", "caramel.")) or key in skip or key == "general.architecture":
            continue
        if field.types:
            writer.add_key_value(
                key, field.contents(), field.types[0], field.types[1] if len(field.types) > 1 else None
            )


def write_model(model, output, lengths, tensors, pair_id, slim=False):
    w = g.GGUFWriter(output, model.value("general.architecture"))
    try:
        skip = {
            "tokenizer.ggml.tokens",
            "tokenizer.ggml.scores",
            "tokenizer.ggml.token_type",
            "tokenizer.chat_template.tts",
            "tokenizer.chat_templates",
        }
        if slim:
            skip.update(k for k in model.reader.fields if k.startswith("clip.audio."))
            skip.add("clip.has_audio_encoder")
        copy_metadata(model, w, skip)
        if slim and TOKEN not in model.tensors:
            w.add_bool("clip.has_audio_encoder", False)
        w.add_string("caramel.pair_id", pair_id)
        w.add_array("caramel.voices", list(lengths))
        if TOKEN in model.tensors:
            pieces, src = template(lengths, slim)
            tokens = model.value("tokenizer.ggml.tokens")[:N_VOCAB]
            if len(set(tokens + pieces)) != len(tokens) + len(pieces):
                raise ValueError("Duplicate token spelling")
            scores = model.value("tokenizer.ggml.scores")[:N_VOCAB]
            types = model.value("tokenizer.ggml.token_type")[:N_VOCAB]
            w.add_token_list(tokens + pieces)
            w.add_token_scores(scores + [-1e9] * len(pieces))
            w.add_token_types(types + [g.TokenType.USER_DEFINED] * len(pieces))
            w.add_chat_template([{"name": "tts", "template": src}])
        for name, t in model.tensors.items():
            if slim and (name.startswith("a.vae.") or name == ORIGINAL):
                continue
            if name not in tensors:
                w.add_tensor(name, t.data, raw_dtype=t.tensor_type)
        for name, (array, qtype) in tensors.items():
            w.add_tensor(name, array, raw_dtype=qtype)
        w.write_header_to_file()
        w.write_kv_data_to_file()
        w.write_tensors_to_file()
    finally:
        w.close()


def save_pair(backbone, projector, output, lengths, embeddings, fusion, precision, slim=False):

    emb = backbone.tensors[TOKEN]
    active = g.quants.quantize(fusion, precision)
    original = projector.tensors.get(ORIGINAL, projector.tensors[FUSION])
    # Keep an unmodified copy of this one matrix for future rebakes. Reset
    # both the old virtual token rows and the old voice-specific adaptation.
    digest = hashlib.sha256(json.dumps(lengths).encode())
    digest.update(embeddings.tobytes())
    digest.update(active.tobytes())
    digest.update(b"slim" if slim else b"full")
    pair_id = digest.hexdigest()[:16]
    stem = f"caramel-2-{emb.tensor_type.name}.gguf"
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(f"Choose a new output directory. {output} exists.")
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        p = Path(temp) / "bake"
        p.mkdir()
        write_model(
            backbone,
            p / stem,
            lengths,
            {TOKEN: (np.vstack([emb.data[:N_VOCAB], embeddings]), emb.tensor_type)},
            pair_id,
            slim,
        )
        updates = {FUSION: (active, precision)}
        if not slim:
            updates[ORIGINAL] = (original.data, original.tensor_type)
        write_model(projector, p / ("mmproj-" + stem), lengths, updates, pair_id, slim)
        p.rename(output)
    print(f"Saved pair {pair_id} in {output} with voices {', '.join(lengths)}", flush=True)


RELEASE = "https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0"
WEIGHTS = (
    ("caramel-2-Q4_0.gguf", 316952320, "7062ce938e8fd2f60ec81f16a7d88e0fe399a4328887bce99fbfdd499bf46809"),
    (
        "mmproj-caramel-2-Q4_0.gguf",
        640129920,
        "4c12edde3008d8fd76e240c0f008d5ca5cec4ed8f4bf87628a71e04370a6be67",
    ),
)


def verified(path, size, sha):
    if not path.is_file() or path.stat().st_size != size:
        return False
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest() == sha


def download(cache, item, offline=False):
    """Fetch pinned public weights. This function never receives the recording."""
    from urllib.request import Request, urlopen

    name, size, sha = item
    dest = cache / name
    if verified(dest, size, sha):
        return dest
    if dest.exists():
        raise ValueError(f"Unexpected checksum for {dest}. Choose a fresh --cache directory.")
    if offline:
        raise ValueError(f"Not cached at {dest}. Supply both paths with -m and -mm.")
    cache.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(".gguf.part")
    if part.is_symlink():
        raise ValueError(f"Unexpected symlink at {part}")
    if verified(part, size, sha):
        part.replace(dest)
        return dest
    pos = part.stat().st_size if part.is_file() else 0
    if pos >= size:
        raise ValueError(f"Invalid partial download at {part}. Choose a fresh --cache directory.")
    print(f"Downloading {name} ({size / 1e6:.0f} MB) from GitHub", flush=True)
    headers = {"Range": f"bytes={pos}-"} if pos else {}
    with urlopen(Request(f"{RELEASE}/{name}", headers=headers), timeout=150) as r:
        if r.status == 200:
            pos = 0
        elif r.status != 206 or not r.headers.get("Content-Range", "").startswith(f"bytes {pos}-"):
            raise ValueError("Download returned an unexpected range")
        mark = pos
        with part.open("ab" if pos else "wb") as f:
            while block := r.read(1 << 20):
                pos += len(block)
                if pos > size:
                    raise ValueError(f"Too many bytes in {name}")
                f.write(block)
                if pos - mark >= (40 << 20):
                    mark = pos
                    print(f"  {pos / size:.0%}", flush=True)
    if not verified(part, size, sha):
        raise ValueError(f"Invalid or incomplete download at {part}. Check the network and retry.")
    part.replace(dest)
    return dest


def run(args):
    voices = {}
    for label in args.voice:
        name, sep, file = label.partition("=")
        if not sep or not re.fullmatch("[a-z][a-z0-9_-]{0,23}", name) or name == "reference" or name in voices:
            raise ValueError("Use a unique lowercase name like --voice ada=ada.wav. 'reference' is reserved.")
        voices[name] = Path(file)
        if not voices[name].is_file():
            raise ValueError(f"Missing recording or voice card {file}")
    if not 1 <= len(voices) <= 4:
        raise ValueError("Choose one to four voices.")
    if args.output.exists():
        raise FileExistsError("Choose a new output directory.")
    if bool(args.model) != bool(args.mmproj):
        raise ValueError("Supply both -m and -mm or neither.")
    if not (0 < args.epsilon <= 100 and 0 < args.ridge <= 100):
        raise ValueError("Both regularizers must be positive and no larger than 100.")
    audio = {
        name: VoiceCard(path) if path.suffix.lower() == ".png" else read_clip(path)
        for name, path in voices.items()
    }
    if not args.model:
        args.model, args.mmproj = [download(args.cache, item, args.offline) for item in WEIGHTS]
    m = Model(args.model, "minicpm")
    a = Model(args.mmproj, "clip")
    if not a.value("clip.has_audio_encoder"):
        raise ValueError("Baking needs the full audio projector. A slim export can only play its presets.")
    if (
        m.value("minicpm.block_count") != 14
        or a.value("clip.gen.audio.projector_type") != "voxcpm2_gen"
        or m.value("caramel.pair_id") != a.value("caramel.pair_id")
        or m.tensors[TOKEN].shape[0] != HIDDEN
        or (m.value("caramel.pair_id") and ORIGINAL not in a.tensors)
    ):
        raise ValueError("Use a matching pair of Caramel-2 GGUF files from this project.")
    settings = assemble(m, a, audio, args.epsilon, args.ridge)
    save_pair(m, a, args.output, *settings, Q[args.precision], args.slim)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("-m", "--model", type=Path, help="Use the local backbone with -mm.")
    ap.add_argument("-mm", "--mmproj", type=Path, help="Use the local audio model with -m.")
    ap.add_argument(
        "--cache",
        type=Path,
        default=Path("caramel-models"),
        help="Without -m and -mm, cache the verified 957 MB release here (default ./caramel-models).",
    )
    ap.add_argument("--offline", action="store_true", help="Never download missing GGUF files.")
    ap.add_argument(
        "--voice",
        action="append",
        required=True,
        metavar="NAME=CLIP",
        help="A recording, Caramel voice PNG or Voice.png poster. First is default. Use voices with permission.",
    )
    ap.add_argument("-o", "--output", type=Path, required=True)
    ap.add_argument(
        "--slim",
        action="store_true",
        help="Remove the reference encoder. Output supports only the selected voices.",
    )
    ap.add_argument("--epsilon", type=float, default=0.03)
    ap.add_argument("--ridge", type=float, default=1.25)
    ap.add_argument("--precision", choices=("Q8_0", "F16"), default="F16")
    try:
        with np.errstate(over="ignore", divide="ignore", invalid="ignore"):
            run(ap.parse_args())
    except (ValueError, OSError, KeyError, RuntimeError) as e:
        ap.error(str(e))


if __name__ == "__main__":
    main()
