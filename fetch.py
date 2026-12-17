#!/usr/bin/env python3
"""Download the four pinned converter inputs. No remote Python code is executed."""

import argparse
import hashlib
import json
import sys
from pathlib import Path
from urllib.request import Request, urlopen

BLOCK = 1 << 20
SOURCES = Path(__file__).with_name("sources.json")


def check(path, expected):
    if not path.is_file() or path.stat().st_size != expected["size"]:
        return False
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(BLOCK), b""):
            h.update(b)
    return h.hexdigest() == expected["hash"]


def fetch(path, entry):
    # Never replace a user's modified checkpoint.
    if path.exists():
        if not check(path, entry):
            raise ValueError(f"Unexpected bytes in {path}. Choose an empty directory.")
        return
    partial = path.with_suffix(path.suffix + ".part")
    start = partial.stat().st_size if partial.is_file() else 0
    if start >= entry["size"] and check(partial, entry):
        partial.replace(path)
        return
    if start >= entry["size"]:
        start = 0
    headers = {"Range": f"bytes={start}-"} if start else {}
    with urlopen(Request(entry["url"], headers=headers), timeout=120) as r:
        if r.status == 200:
            start = 0
        elif r.status != 206 or not r.headers.get("Content-Range", "").startswith(f"bytes {start}-"):
            raise ValueError(f"Invalid server range for {path.name}")
        with partial.open("ab" if start else "wb") as f:
            total = start
            while buf := r.read(BLOCK):
                total += len(buf)
                if total > entry["size"]:
                    raise ValueError(f"Too many bytes for {path.name}")
                f.write(buf)
                if sys.stderr.isatty():
                    print(f"\r{path.name} {total / entry['size']:5.1%}", end="", file=sys.stderr, flush=True)
            if sys.stderr.isatty():
                print(file=sys.stderr)
    if not check(partial, entry):
        raise ValueError(f"Check failed for {partial}. Check your network and rerun.")
    partial.replace(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("target", type=Path)
    ap.add_argument("--check", action="store_true", help="verify existing files without downloading")
    args = ap.parse_args()
    if not args.check:
        args.target.mkdir(exist_ok=True, parents=True)
    for item in json.loads(SOURCES.read_text(encoding="utf-8")):
        path = args.target / item["name"]
        if args.check:
            if not check(path, item):
                raise SystemExit(f"Missing or invalid file {path}")
        else:
            fetch(path, item)
        print("OK", item["hash"], path.name)


if __name__ == "__main__":
    main()
