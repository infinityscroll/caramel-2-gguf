import base64
import json
import re
import struct
import unittest
from pathlib import Path

import bake
from builder import package

ROOT = Path(__file__).resolve().parents[1]
BUILDER = ROOT / "builder"


class BuilderTests(unittest.TestCase):
    def test_one_file_and_offline_policy(self):
        html = (ROOT / "docs/make.html").read_bytes()
        self.assertEqual(package.render(), html)
        self.assertIn(b"default-src 'none'; connect-src 'none'", html)
        self.assertIn(b"worker-src blob:", html)
        self.assertNotIn(b"<script src=", html)
        self.assertNotIn(b"__EXAMPLE__", html)
        for part in ("core.wasm", "fused.wasm", "voices/captain.wav"):
            path = (ROOT if "/" in part else BUILDER) / part
            self.assertIn(base64.b64encode(path.read_bytes()), html)
        for name in ("archive.js", "ui.js", "worker.js", "inference.js", "gguf.js"):
            src = (BUILDER / name).read_text(encoding="utf-8")
            self.assertNotRegex(
                src, r"\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|importScripts|localStorage|indexedDB)\b"
            )

    def test_identical_calibration(self):
        src = (BUILDER / "calibration.js").read_text(encoding="utf-8")
        data = re.sub(r",\s*\]", "]", src.split(" = ", 1)[1].split(";")[0])
        self.assertEqual(bake.CALIBRATION, json.loads(data))
        self.assertLessEqual(max(map(len, bake.CALIBRATION)) + 77, 128)

    def test_pinned_directory(self):
        data = json.loads((BUILDER / "desktop.json").read_text())
        self.assertRegex(data["hash"], "^[a-f0-9]{64}$")
        directory = base64.b64decode(data["index"], validate=True)
        signature, _, _, count, total, size, offset, comment = struct.unpack("<4s4H2IH", directory[-22:])
        self.assertEqual((signature, count, total, comment), (b"PK\x05\x06", 107, 107, 0))
        self.assertEqual(offset, data["offset"])
        self.assertEqual(size + 22, len(directory))
        self.assertIn(b"Caramel-2/models/mmproj-caramel-2-Q4_0.gguf", directory)
        self.assertNotIn(b"editor/make.html", directory)

    def test_browser_reports_cover_speaker_and_text(self):
        record = json.loads((ROOT / "bench/personal.json").read_text())
        self.assertEqual(record["readback"]["compared"], 60)
        self.assertEqual(record["readback"]["words"], sum(r["words"] for r in record["trials"]))
        self.assertEqual(record["readback"]["edits"], sum(r["edits"] for r in record["trials"]))
        self.assertEqual(
            record["readback"]["matched_reference"], sum(r["voice"] == r["closest"] for r in record["trials"])
        )
        self.assertEqual(len(record["weights"]), 3)
        for pair in record["weights"].values():
            self.assertEqual(len(pair), 2)
            self.assertLess(sum(t["size"] for t in pair), 757000000)
            for t in pair:
                self.assertRegex(t["sha256"], "^[a-f0-9]{64}$")
