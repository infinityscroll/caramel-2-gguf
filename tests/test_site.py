import json
import unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse

import caramel

DOCS = Path(__file__).resolve().parents[1] / "docs"


class Inventory(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []
        self.files = []
        self.fragments = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if "id" in fields:
            self.ids.append(fields["id"])
        for key in ("href", "src"):
            url = fields.get(key)
            if not url:
                continue
            if url.startswith("#"):
                self.fragments.append(url[1:])
            elif not urlparse(url).scheme:
                self.files.append(url)


class ListeningTests(unittest.TestCase):
    def test_ids_and_relative_links(self):
        for base, source in (
            (DOCS, (DOCS / "index.html").read_text(encoding="utf-8")),
            (DOCS, (DOCS / "lab.html").read_text(encoding="utf-8")),
            (DOCS / "live", (DOCS / "live/index.html").read_text(encoding="utf-8")),
            (DOCS, caramel.STUDIO),
        ):
            html = Inventory()
            html.feed(source)
            self.assertEqual(len(html.ids), len(set(html.ids)), "HTML identifiers must be unique")
            for target in html.fragments:
                self.assertIn(target, html.ids)
            for path in html.files:
                destination = urlparse(path)
                target = base / destination.path
                if target.is_dir():
                    target = target / "index.html"
                self.assertTrue(target.is_file(), path)
                if destination.fragment:
                    linked = Inventory()
                    linked.feed(target.read_text(encoding="utf-8"))
                    self.assertIn(destination.fragment, linked.ids, path)

    def test_complete_gallery(self):
        raw = (DOCS / "samples.js").read_text(encoding="utf-8").strip()
        samples = json.loads(raw.removeprefix("window.caramelSamples = ").removesuffix(";"))
        self.assertEqual(len(samples), 60)
        for mode in ("reference", "baked", "fast", "personal", "rows-only", "html-fast", "html-detail"):
            rows = json.loads((DOCS.parent / "bench" / (mode + ".json")).read_text())["trials"]
            self.assertEqual(len(rows), 60)
            for row in rows:
                key = Path(row["file"]).stem
                self.assertGreater((DOCS / "samples" / mode / (key + ".mp3")).stat().st_size, 1024)
                self.assertEqual(samples[key]["text"], row["text"])
                self.assertEqual(samples[key]["seed"], row["seed"])
                self.assertEqual(samples[key][mode]["edits"], row["edits"])
                self.assertEqual(samples[key][mode]["heard"], row["heard"])
                self.assertEqual(samples[key][mode]["closest"], row["closest"])
                self.assertEqual(samples[key][mode]["duration"], row["duration"])
                self.assertEqual(samples[key][mode]["first"], round(row["first"] * 1000))
