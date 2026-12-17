"""Build a portable, offline server from a clean npm ci and the pinned site files."""

import argparse
import hashlib
import json
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
here = root / "realtime"
prefix = "Caramel-Live/"
unix = """#!/bin/sh
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
    echo "Install Node.js 22.18 or newer and try again."
    exit 1
fi
exec node realtime/server.mjs --open "$@"
"""
windows = r"""@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.18 or newer and try again.
  pause
  exit /b 1
)
node realtime\server.mjs --open %*
if errorlevel 1 pause
"""


def inputs():
    ws = here / "node_modules/ws"
    expected = json.loads((here / "package.json").read_text())["dependencies"]["ws"]
    if json.loads((ws / "package.json").read_text())["version"] != expected:
        raise SystemExit("Run npm ci --prefix realtime --ignore-scripts.")
    for name in (
        "LICENSE",
        "NOTICE",
        "LICENSE.ggml",
        "docs/NOTICES.txt",
        "docs/mark.svg",
        "docs/instant.js",
        "docs/natural.js",
        "docs/cards/Ada.png",
        "docs/cards/Captain.png",
        "docs/fonts/geist.woff2",
        "docs/fonts/OFL.txt",
        "docs/natural/NOTICES.txt",
        "web/player/voices.json",
        "web/natural/manifest.json",
        "realtime/package.json",
        "realtime/package-lock.json",
        "realtime/README.md",
        "realtime/check.mjs",
        "realtime/server.mjs",
        "realtime/engine.mjs",
        "realtime/pipe.mjs",
        "realtime/cpu.mjs",
        "realtime/test.mjs",
    ):
        yield root / name
    for name in [
        "index.html",
        "style.css",
        "audio.mjs",
        "meter.mjs",
        "player.mjs",
        "source.mjs",
        "turn.mjs",
        "segment.mjs",
    ]:
        yield root / "docs/live" / name
    for name in json.loads((root / "web/natural/manifest.json").read_text())["files"]:
        yield root / "docs/natural" / name
    for f in ("LICENSE", "package.json", "index.js", "wrapper.mjs", "browser.js"):
        yield ws / f
    yield from ws.glob("lib/*.js")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--story", action="store_true", help="Include the offline TinyStories language model.")
    args = parser.parse_args()
    dest = args.output
    dest.parent.mkdir(exist_ok=True, parents=True)
    files = {path.relative_to(root).as_posix(): path.read_bytes() for path in inputs()}
    files["Caramel Live.command"] = unix.encode()
    files["Caramel Live.cmd"] = windows.replace("\n", "\r\n").encode()
    files["START HERE.txt"] = (here / "START.txt").read_bytes()
    if args.story:
        for name in (
            "docs/live/story.mjs",
            "docs/live/story/worker.mjs",
            "docs/live/story/story.bin",
            "web/story/LICENSE",
            "web/story/NOTICE",
            "web/story/PRIVOID.md",
        ):
            files[name] = (root / name).read_bytes()
        files["START HERE.txt"] += (
            b"\nThis edition also contains Privoid TinyStories 30M. Open Story and\n"
            b"choose Tell a story to stream generated words without another server.\n"
            b"See web/story/NOTICE and web/story/LICENSE for authorship and terms.\n"
        )
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as out:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(prefix + name, (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if name.endswith(".command") else 0o100644) << 16
            out.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    digest = hashlib.sha256(dest.read_bytes()).hexdigest()
    print(digest, dest.stat().st_size, len(files))
    dest.with_name(dest.name + ".sha256").write_bytes(f"{digest}  {dest.name}\n".encode())


if __name__ == "__main__":
    main()
