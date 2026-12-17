import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import gguf as g
import numpy as np

import bake
import convert
import fetch

ROOT = Path(__file__).resolve().parents[1]


class CompilerTests(unittest.TestCase):
    def test_pinned_download_matches_manifest(self):
        manifest = json.loads((ROOT / "weights.json").read_text())
        self.assertEqual(manifest["release"], bake.RELEASE)
        items = [(i["name"], i["size"], i["sha256"]) for i in manifest["weights"]]
        self.assertEqual(items, list(bake.WEIGHTS))

    def test_cached_gguf_is_verified_before_use(self):
        good = b"mock model"
        item = ("test.gguf", len(good), hashlib.sha256(good).hexdigest())
        with tempfile.TemporaryDirectory() as d, patch("urllib.request.urlopen") as network:
            path = Path(d) / item[0]
            with self.assertRaisesRegex(ValueError, "Not cached"):
                bake.download(path.parent, item, offline=True)
            path.write_bytes(good)
            self.assertEqual(bake.download(path.parent, item), path)
            path.write_bytes(b"x" * len(good))
            with self.assertRaisesRegex(ValueError, "checksum"):
                bake.download(path.parent, item)
            network.assert_not_called()

    def test_existing_source_cannot_be_overwritten(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "config.json"
            path.write_bytes(b"personal")
            with self.assertRaises(ValueError):
                fetch.fetch(path, {"name": path.name, "size": 4, "hash": ""})
            self.assertEqual(path.read_bytes(), b"personal")

    def test_q4_layout(self):
        rng = np.random.default_rng(22)
        x = rng.normal(size=(123, 512)).astype("f4")
        x[0] = 0
        packed = convert.fit_q4(x)
        self.assertEqual(packed.shape, (123, 16 * 18))
        self.assertEqual(packed.dtype, np.uint8)
        q = g.GGMLQuantizationType.Q4_0
        decoded = g.quants.dequantize(packed, q)
        baseline = g.quants.dequantize(g.quants.quantize(x, q), q)
        self.assertTrue(np.all(decoded[0] == 0))
        self.assertLess(np.mean((decoded - x) ** 2), np.mean((baseline - x) ** 2))

    def test_rotation_keeps_heads_independent(self):
        x = np.arange(16).reshape(8, 2)
        np.testing.assert_array_equal(convert.rotary_order(x, 2), x[[0, 2, 1, 3, 4, 6, 5, 7]])

    def test_calibration_is_disjoint(self):
        phrases = (ROOT / "bench/lines.txt").read_text().splitlines()
        source = (ROOT / "bake.py").read_text()
        self.assertEqual(len(set(phrases)), 20)
        self.assertEqual(len(bake.CALIBRATION), 48)
        self.assertTrue(all(phrase not in source for phrase in phrases))
        self.assertTrue(all(row[-1] == bake.AUDIO_START for row in bake.CALIBRATION))

    def test_injection_rejected_before_downloading(self):
        from argparse import Namespace

        with patch("bake.download") as download:
            for bad in ("bad'voice", "../name", "reference", " ", "{{x}}", "bad\nvoice"):
                with self.assertRaisesRegex(ValueError, "lowercase"):
                    bake.run(Namespace(voice=[f"{bad}=clip.wav"]))
            download.assert_not_called()

    def test_full_and_slim_templates(self):
        for slim in (True, False):
            pieces, template = bake.template({"alice": 4, "bob": 5}, slim=slim)
            self.assertEqual(len(set(pieces)), 9)
            self.assertEqual(template.count(pieces[0]), 2)
            self.assertIn("voice == 'bob'", template)
            self.assertEqual("voice == 'reference'" in template, not slim)
            self.assertTrue(template.endswith("{{ messages[0]['content'] }}"))

    def test_clips(self):
        for name in ("ada", "emil", "sage", "captain", "rory"):
            pcm = bake.read_clip(ROOT / "voices" / (name + ".wav"))
            self.assertTrue(2 * bake.SAMPLE_RATE <= len(pcm) <= 12 * bake.SAMPLE_RATE)

    def test_projection_preserves_generated_audio_space(self):
        # The constrained solve must also protect FSQ's nonzero bias.
        rng = np.random.default_rng(7)
        n, width = 5, 32

        def sample(*shape):
            return rng.standard_normal(shape).astype("f4")

        class Mini:
            def __init__(self):
                self.tensors = {
                    bake.FUSION: sample(width, 2 * width),
                    "a.gen.fsq.in.weight": sample(6, width),
                    "a.gen.fsq.in.bias": sample(6),
                    "a.gen.fsq.out.weight": sample(width, 6),
                    "a.gen.fsq.out.bias": sample(width),
                }

            def __call__(self, key):
                return self.tensors[key]

            linear = bake.Model.linear

        model = Mini()
        h, x, t = sample(n, width), sample(n, width), sample(11, width)
        with patch("bake.HIDDEN", width), np.errstate(all="ignore"):
            new = bake.adapt(model, h, x, t, epsilon=0.01, ridge=1e-6)
            old = model(bake.FUSION)
            np.testing.assert_array_equal(new[:, width:], old[:, width:])
            probes = model.linear("a.gen.fsq.out", sample(64, 6))
            diff = probes @ (new[:, :width] - old[:, :width]).T
            np.testing.assert_allclose(diff, 0, atol=3e-5)
            quant = np.round(np.tanh(model.linear("a.gen.fsq.in", h)) * 9) / 9
            expected = np.hstack([model.linear("a.gen.fsq.out", quant), x]) @ old.T
            np.testing.assert_allclose(h @ new[:, :width].T, expected, atol=1e-4, rtol=4e-5)


if __name__ == "__main__":
    unittest.main()
