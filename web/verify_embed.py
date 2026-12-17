"""Validate an offline file against the two GGUFs and optionally its exact template."""

import argparse
import base64
import hashlib
import re
from pathlib import Path


def ensure(condition):
    if not condition:
        raise ValueError("Unexpected standalone page or model data.")


TAG = re.compile(rb"<script>Caramel.begin\((\d),(\d+)\)</script>\n")
PREFIX = b'<script type="application/octet-stream">'
SUFFIX = b"</script><script>Caramel.push()</script>\n"
CHUNK = 3 * 1024 * 1024


def verify(file, models, *, personal=False, expected=None):
    hashes = {}
    with file.open("rb") as inp:
        header = bytearray()
        line = inp.readline(CHUNK)
        while line and not TAG.fullmatch(line) and len(header) < CHUNK:
            header.extend(line)
            line = inp.readline(CHUNK)
        ensure(TAG.fullmatch(line))
        ensure(b"connect-src 'none'" in header and b"<script src=" not in header)
        if expected is not None:
            ensure(header == expected)
        if personal:
            ensure(b'id="capture"' not in header and b"getUserMedia" not in header)
            ensure(b"__CAPTAIN__" not in header and b"UklGR" not in header)
        for i, filename in enumerate(["caramel-2-Q4_0.gguf", "mmproj-caramel-2-Q4_0.gguf"]):
            m = TAG.fullmatch(line)
            target = models / filename
            ensure(m and int(m[1]) == i and int(m[2]) == target.stat().st_size)
            digest = hashlib.sha256()
            with target.open("rb") as fp:
                while b := fp.read(CHUNK):
                    encoded = inp.readline(4 * 1024 * 1024 + len(PREFIX) + len(SUFFIX))
                    ensure(encoded.startswith(PREFIX) and encoded.endswith(SUFFIX))
                    ensure(base64.b64decode(encoded[len(PREFIX) : -len(SUFFIX)], validate=True) == b)
                    digest.update(b)
            hashes[filename] = digest.hexdigest()
            line = inp.readline(128)
        ensure(line == b"<script>Caramel.open()</script></body></html>\n" and not inp.read(1))
    return hashes


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("file", type=Path)
    cli.add_argument("models", type=Path, help="Folder containing both independent GGUFs")
    cli.add_argument("--personal", action="store_true", help="Expect a speaker-only export")
    cli.add_argument("--template", action="store_true", help="Check the whole HTML against npm run compile")
    args = cli.parse_args()
    expected = None
    if args.template:
        from assemble import headers

        expected = headers()[2 if args.personal else 0].encode("utf-8")
    for name, value in verify(args.file, args.models, personal=args.personal, expected=expected).items():
        print(value, name)
