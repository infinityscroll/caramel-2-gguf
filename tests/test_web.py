"""Package and inspect known pairs without checking any real weights into Git."""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path

from web.assemble import embed
from web.verify_embed import verify


class OfflinePage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.page = self.root / "standalone.html"
        self.head = "<!doctype html><meta content=\"connect-src 'none'\">\n"
        a, b = b"a" * (3 * 1024 * 1024 + 1), b"</script>\x00Voice"
        (self.root / "caramel-2-Q4_0.gguf").write_bytes(a)
        (self.root / "mmproj-caramel-2-Q4_0.gguf").write_bytes(b)
        with contextlib.redirect_stdout(io.StringIO()):
            embed(self.page, self.head, [a, b])

    def test_segment_boundaries(self):
        result = verify(self.page, self.root, personal=True, expected=self.head.encode())
        self.assertEqual(len(result), 2)
        self.assertNotIn(b"</script>\x00Voice", self.page.read_bytes())

    def test_reject_changed_end_data_and_template(self):
        with self.assertRaises(ValueError):
            verify(self.page, self.root, expected=b"something else")
        data = self.page.read_bytes()
        for broken in [data[:-1], data + b"x", data.replace(b"YWFh", b"WWFh", 1)]:
            self.page.write_bytes(broken)
            with self.assertRaises(ValueError):
                verify(self.page, self.root)

    def test_reject_recorder_in_a_personal_file(self):
        self.page.write_bytes(b'<dialog id="capture"></dialog>\n' + self.page.read_bytes())
        with self.assertRaises(ValueError):
            verify(self.page, self.root, personal=True)

    def test_no_overwrite(self):
        with self.assertRaises(FileExistsError):
            embed(self.page, self.head, [b"", b""])
