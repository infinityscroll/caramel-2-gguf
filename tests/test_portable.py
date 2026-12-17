import hashlib
import json
import struct
import tempfile
import unittest
import zipfile
from pathlib import Path

import caramel
from tools import portable

ROOT = Path(__file__).resolve().parents[1]


def field(name, value):
    return struct.pack("<Q", len(name)) + name + value


def mock_header(pair_id, name, full):
    return (
        b"GGUF"
        + field(b"caramel.pair_id", struct.pack("<IQ", 8, 16) + pair_id)
        + field(b"caramel.voices", struct.pack("<IIQ", 9, 8, 1) + field(name, b""))
        + field(b"clip.has_audio_encoder", struct.pack("<IB", 7, full))
    )


class PortableTests(unittest.TestCase):
    def test_metadata_and_pair_integrity(self):
        with tempfile.TemporaryDirectory() as f:
            a, b = Path(f) / "main", Path(f) / "audio"
            pid = b"abcdef0123456789"
            a.write_bytes(mock_header(pid, b"pilot", False))
            b.write_bytes(mock_header(pid, b"pilot", False))
            self.assertEqual(caramel.voice_info(a, b), (["pilot"], False))
            b.write_bytes(mock_header(pid, b"pilot", True))
            self.assertEqual(caramel.voice_info(a, b), (["pilot"], True))
            b.write_bytes(mock_header(pid[::-1], b"pilot", True))
            with self.assertRaisesRegex(ValueError, "different exports"):
                caramel.voice_info(a, b)
            a.write_bytes(mock_header(pid[::-1], b"</script>", False))
            with self.assertRaisesRegex(ValueError, "preset name"):
                caramel.voice_info(a, b)

    def test_static_server_separates_web_root(self):
        with tempfile.TemporaryDirectory() as d:
            args = caramel.serve_args(Path(d), ["pilot"], False, 8172)
            self.assertEqual(args[args.index("--host") + 1], "127.0.0.1")
            self.assertEqual(args[args.index("--cors-origins") + 1], "localhost")
            web = args[args.index("--path") + 1]
            self.assertEqual(list(web.iterdir()), [web / "index.html"])
            html = (web / "index.html").read_text(encoding="utf-8")
            self.assertIn('["pilot"]', html)
            self.assertIn("full = false", html)
            self.assertNotIn("__PRESETS__", html)

    def test_native_file_selection(self):
        for file in (
            "llama-server.exe",
            "llama-tts",
            "libomp.dll",
            "libggml-base.so.1",
            "libllama-server-impl.dylib",
            "libmtmd.1.dylib",
            "LICENSE-LLVM-OpenMP",
        ):
            self.assertTrue(portable.selected(file), file)
        for file in ("ggml-rpc-server", "llama-cli", "llama-bench-impl.dll", "libllama-fit-params-impl.so"):
            self.assertFalse(portable.selected(file), file)

    def test_archive_contains_executable_flag(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / "bundle"
            src.mkdir()
            (src / "Caramel.command").write_text("#!/bin/sh\n")
            portable.checksums(src)
            archive = Path(d) / "test.zip"
            portable.bundle(src, archive)
            with zipfile.ZipFile(archive) as z:
                self.assertIsNone(z.testzip())
                command = z.getinfo("Caramel-2/Caramel.command")
                self.assertEqual(command.external_attr >> 16 & 0o777, 0o755)
                self.assertIn(b"Caramel.command", z.read("Caramel-2/SHA256SUMS"))

    def test_published_waveform_fingerprints(self):
        reports = json.loads((ROOT / "bench/platforms.json").read_text())
        self.assertEqual(set(reports), set(caramel.RUNTIMES))
        for report in reports.values():
            for mode in ("cli", "server", "reference"):
                item = report[mode]
                contents = (ROOT / "docs/systems" / item["file"]).read_bytes()
                self.assertEqual(item["sha256"], hashlib.sha256(contents).hexdigest())
                self.assertEqual(struct.unpack_from("<I", contents, 24)[0], 48000)
