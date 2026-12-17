"""Build the independent HTML compiler, then optionally attach it to a desktop ZIP."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import shutil
import stat
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DOCS = ROOT / "docs"
PIN = HERE / "desktop.json"


def b64(raw):
    return base64.b64encode(raw).decode("ascii")


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def describe(path):
    # Save the index before appending this builder. Readers use our copy
    # and the exact prefix. That avoids any circular checksum dependency.
    with ZipFile(path) as z:
        assert "Caramel-2/editor/make.html" not in z.namelist()
        assert b'id="buildVoice"' in z.read("Caramel-2/editor/index.html")
        assert {"win-cpu-x64", "win-cpu-arm64", "ubuntu-x64", "ubuntu-arm64", "macos-arm64"}.issubset(
            {n.split("/")[2] for n in z.namelist() if n.startswith("Caramel-2/runtime/")}
        )
        offset = z.start_dir
    with path.open("rb") as file:
        file.seek(offset)
        index = file.read()
    assert len(index) < 64 << 10
    return {"offset": offset, "hash": digest(path), "index": b64(index)}


def read(path):
    return path.read_text(encoding="utf-8")


def render():
    meta = json.loads(read(PIN))
    source = '"use strict";\nglobalThis.CarPackage = ' + json.dumps(meta, separators=(",", ":")) + ";\n"
    for part in ("calibration.js", "archive.js", "gguf.js", "inference.js", "worker.js"):
        source += read(HERE / part) + "\n"
    source = source.replace("__FUSED_WASM__", b64((HERE / "fused.wasm").read_bytes()))
    source = source.replace("__STRICT_WASM__", b64((HERE / "core.wasm").read_bytes()))
    app = read(HERE / "ui.js").replace("__EXAMPLE__", b64((ROOT / "voices/captain.wav").read_bytes()))
    assert "</script" not in (source + app).lower()
    style = read(HERE / "ui.css").replace("__FONT__", b64((DOCS / "fonts/geist.woff2").read_bytes()))
    page = read(HERE / "page.html")
    for token, content in [
        ("__WORKER__", source),
        ("__SCRIPT__", app),
        ("__CSS__", style),
        ("__OFL__", read(DOCS / "fonts/OFL.txt")),
        ("__LICENSE__", read(ROOT / "LICENSE")),
        ("__NOTICE__", read(ROOT / "NOTICE")),
    ]:
        assert page.count(token) == 1
        page = page.replace(token, content)
    return page.encode("utf-8")


def package(base, output, page):
    if output.exists():
        raise FileExistsError(output)
    if describe(base) != json.loads(read(PIN)):
        raise ValueError("The base differs from the pinned package. Use --pin for your own distribution.")
    shutil.copyfile(base, output)
    with ZipFile(output, "a") as z:
        info = ZipInfo("Caramel-2/editor/make.html", (2026, 12, 17, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (stat.S_IFREG | 0o644) << 16
        info.compress_type = ZIP_DEFLATED
        z.writestr(info, page)
        checksum = ZipInfo("Caramel-2/BUILDER-SHA256", (2026, 12, 17, 0, 0, 0))
        checksum.create_system = 3
        checksum.external_attr = (stat.S_IFREG | 0o644) << 16
        z.writestr(checksum, hashlib.sha256(page).hexdigest() + "  editor/make.html\n")
    check = digest(output)
    (output.parent / (output.name + ".sha256")).write_text(check + "  " + output.name + "\n", encoding="ascii")
    print(output, output.stat().st_size, check)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path)
    parser.add_argument("--pin", action="store_true", help="Trust this local base archive in a fresh build.")
    parser.add_argument("--zip", type=Path, help="Append the builder and create a new full ZIP.")
    parser.add_argument("--check", action="store_true", help="Check that HTML matches its source.")
    parser.add_argument("--page", type=Path, default=DOCS / "make.html")
    args = parser.parse_args()
    if (args.pin or args.zip) and not args.base:
        parser.error("--pin and --zip need --base")
    if args.pin:
        PIN.write_text(json.dumps(describe(args.base), indent=2) + "\n", encoding="ascii")
    page = render()
    if args.check:
        if args.page.read_bytes() != page:
            raise ValueError("Rebuild make.html from the current sources.")
    else:
        args.page.write_bytes(page)
    print(args.page, len(page), hashlib.sha256(page).hexdigest())
    if args.zip:
        package(args.base, args.zip, page)


if __name__ == "__main__":
    main()
