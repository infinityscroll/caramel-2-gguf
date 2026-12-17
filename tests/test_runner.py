import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import bake
import caramel

ROOT = Path(__file__).resolve().parents[1]


class Response(io.BytesIO):
    def __init__(self, body, status, headers=None):
        super().__init__(body)
        self.status = status
        self.headers = headers or {}


class RunnerTests(unittest.TestCase):
    def test_labels_match_archives(self):
        self.assertEqual(caramel.WEIGHTS, bake.WEIGHTS)
        self.assertEqual(caramel.RELEASE, bake.RELEASE)
        archive = json.loads((ROOT / "runtimes.json").read_text())
        self.assertEqual(len(caramel.RUNTIMES), len(archive))
        for key, (size, digest) in caramel.RUNTIMES.items():
            suffix = "zip" if key.startswith("win-") else "tar.gz"
            name = f"llama-{caramel.BUILD}-bin-{key}.{suffix}"
            self.assertEqual(archive[name], dict(url=f"{caramel.RUNTIME_URL}/{name}", size=size, sha256=digest))

    def test_detect(self):
        for system, machine, expected in (
            ("Darwin", "arm64", "macos-arm64"),
            ("Windows", "AMD64", "win-cpu-x64"),
            ("Windows", "ARM64", "win-cpu-arm64"),
            ("Linux", "x86_64", "ubuntu-x64"),
            ("Linux", "aarch64", "ubuntu-arm64"),
        ):
            with patch("platform.system", return_value=system), patch("platform.machine", return_value=machine):
                self.assertEqual(caramel.detect(), expected)
        with patch("platform.machine", return_value="unknown"), self.assertRaises(ValueError):
            caramel.detect()

    def test_offline_enforced_even_if_cached_file_is_corrupted(self):
        digest = hashlib.sha256(b"abc").hexdigest()
        with tempfile.TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as get:
            path = Path(tmp) / "test"
            args = (path.parent, "https://example.org/test", 3, digest, True)
            with self.assertRaisesRegex(ValueError, "Missing"):
                caramel.fetch(*args)
            path.write_bytes(b"xyz")
            with self.assertRaisesRegex(ValueError, "checksum"):
                caramel.fetch(*args)
            self.assertEqual(path.read_bytes(), b"xyz")
            path.write_bytes(b"abc")
            self.assertEqual(caramel.fetch(*args), path)
            get.assert_not_called()

    def test_partial_files(self):
        url = "https://example.org/one.gguf"
        data = b"test" * 8
        digest = hashlib.sha256(data).hexdigest()
        item = ("one.gguf", len(data), digest)
        for fetch in (lambda d: caramel.fetch(d, url, len(data), digest), lambda d: bake.download(d, item)):
            with tempfile.TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as get:
                path = Path(tmp) / item[0]
                partial = path.with_suffix(".gguf.part")
                partial.write_bytes(data[:4])
                get.return_value = Response(data[4:], 206, {"Content-Range": "bytes 1-31/32"})
                with self.assertRaisesRegex(ValueError, "range"):
                    fetch(path.parent)
                self.assertEqual(partial.read_bytes(), data[:4])
                get.return_value = Response(data[4:], 206, {"Content-Range": "bytes 4-31/32"})
                self.assertEqual(fetch(path.parent), path)
                self.assertEqual(get.call_args.args[0].get_header("Range"), "bytes=4-")
                self.assertEqual(path.read_bytes(), data)
                self.assertFalse(partial.exists())
                path.unlink()
                partial.write_bytes(data[:4])
                get.return_value = Response(data, 200)
                self.assertEqual(fetch(path.parent).read_bytes(), data)

    def test_custom_pair_and_cpu(self):
        with tempfile.TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as get:
            directory = Path(tmp)
            with self.assertRaisesRegex(ValueError, "two Caramel"):
                caramel.models(directory, custom=directory)
            for name, *_ in caramel.WEIGHTS:
                (directory / name).touch()
            args = caramel.arguments(*caramel.models(directory, custom=directory), cpu=True)
            self.assertIn("--offline", args)
            self.assertIn("--no-mmproj-offload", args)
            self.assertEqual(args[args.index("-ngl") + 1], "0")
            get.assert_not_called()

    def test_speech_cannot_replace_an_existing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "clip.wav"
            dst = Path(tmp) / "another.wav"
            src.write_bytes(b"x" * 100)
            dst.write_bytes(b"keep")
            with self.assertRaises(FileExistsError):
                caramel.save(src, dst)
            self.assertEqual(dst.read_bytes(), b"keep")
