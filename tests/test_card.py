"""Decode the actual published card independently of the browser."""

import hashlib
import tempfile
import unittest
import zlib
from pathlib import Path

from bake import VoiceCard

EXAMPLE = Path(__file__).resolve().parents[1] / "docs" / "Captain.png"


class CardTests(unittest.TestCase):
    def test_poster_rows(self):
        captain = VoiceCard(EXAMPLE.parent / "cards/Captain.png")
        self.assertEqual(captain.rows.tobytes(), VoiceCard(EXAMPLE).rows.tobytes())
        ada = VoiceCard(EXAMPLE.parent / "cards/Ada.png")
        self.assertEqual(ada.rows.shape, (35, 1152))
        self.assertNotEqual(ada.name, captain.name)

    def test_resealed_invalid_poster(self):
        poster = bytearray((EXAMPLE.parent / "cards/Captain.png").read_bytes())
        start = poster.index(b"caRM")
        end = start + 4 + int.from_bytes(poster[start - 4 : start], "big")
        poster[end - 32] ^= 1
        poster[end : end + 4] = zlib.crc32(poster[start:end]).to_bytes(4, "big")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "card.png"
            for bad in (poster, poster[:30], poster[:-1], poster + b"bad"):
                path.write_bytes(bad)
                with self.assertRaises(ValueError):
                    VoiceCard(path)

    def test_browser_fixture(self):
        card = VoiceCard(EXAMPLE)
        self.assertEqual(card.name, "captain")
        self.assertEqual(card.rows.shape, (34, 1152))
        self.assertEqual(
            hashlib.sha256(card.rows.tobytes()).hexdigest(),
            "479d147b9921d13aaee5a798e41dc22e07d36d3735b49d1173a519c1f0686953",
        )

    def test_reject_corruption(self):
        png = EXAMPLE.read_bytes()
        pos = png.index(b"IDAT")
        n = int.from_bytes(png[pos - 4 : pos], "big")
        pixels = bytearray(zlib.decompress(png[pos + 4 : pos + 4 + n]))
        pixels[233 * 1057 + 49 + 12] ^= 1
        modified = b"IDAT" + zlib.compress(pixels)
        changed = (
            png[: pos - 4]
            + (len(modified) - 4).to_bytes(4, "big")
            + modified
            + zlib.crc32(modified).to_bytes(4, "big")
            + png[pos + 8 + n :]
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "copy.png"
            for data in [
                b"",
                png[:400],
                png + b"extra",
                png[: pos + 32] + b"abc" + png[pos + 35 :],
                bytes(2 * 1024 * 1024 + 1),
            ]:
                path.write_bytes(data)
                with self.assertRaises(ValueError):
                    VoiceCard(path)
            path.write_bytes(changed)
            with self.assertRaisesRegex(ValueError, "checksum"):
                VoiceCard(path)
