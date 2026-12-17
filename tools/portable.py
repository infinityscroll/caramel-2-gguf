#!/usr/bin/env python3
"""Build a self-contained folder from checksum-pinned upstream downloads (Python 3.12+)."""

from __future__ import annotations

import argparse
import hashlib
import shutil
import stat
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "desktop"
sys.path.insert(0, str(ROOT))

import caramel  # noqa: E402


def selected(name):
    # Keep only the server, CLI, their shared libraries and notices.
    if name.startswith("LICENSE"):
        return True
    if name in {"llama-server", "llama-tts", "llama-server.exe", "llama-tts.exe"}:
        return True
    if "-impl." in name:
        return "server-impl." in name
    if name.endswith(".dylib"):
        return name.endswith(".1.dylib")
    return name.endswith((".dll", ".so.1", ".so")) and name not in {
        "libllama-common.so",
        "libllama.so",
        "libmtmd.so",
        "libggml.so",
        "libggml-base.so",
    }


def include_runtime(cache, target, folder, offline):
    with tempfile.TemporaryDirectory() as temp:
        distribution = caramel.runtime(cache, target, Path(temp), offline=offline)
        dest = folder / "runtime" / target
        dest.mkdir(parents=True)
        for f in sorted(distribution.iterdir()):
            if selected(f.name) and f.is_file():
                # Resolve upstream relative symlinks into normal files so a
                # ZIP extracted on Windows can also be carried to a Unix box.
                if not f.resolve().is_relative_to(distribution.resolve()):
                    raise ValueError(f"Unexpected runtime member {f.name}")
                shutil.copyfile(f, dest / f.name)
                (dest / f.name).chmod(0o644 if f.name.startswith("LICENSE") else 0o755)
        if not (dest / ("llama-server.exe" if target.startswith("win") else "llama-server")).is_file():
            raise ValueError(f"Missing llama-server for {target}")


def checksums(folder):
    lines = []
    for f in sorted(folder.rglob("*")):
        if f.is_file():
            with f.open("rb") as stream:
                sha = hashlib.file_digest(stream, "sha256").hexdigest()
            lines.append(f"{sha}  {f.relative_to(folder).as_posix()}")
    (folder / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def bundle(folder, archive):
    print(f"Writing {archive}", flush=True)
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as z:
        for path in sorted(folder.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(folder)
            info = zipfile.ZipInfo("Caramel-2/" + rel.as_posix(), (2026, 12, 17, 0, 0, 0))
            execute = path.name == "Caramel.command" or (
                rel.parts[0] == "runtime" and len(rel.parts) > 2 and not path.name.startswith("LICENSE")
            )
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | (0o755 if execute else 0o644)) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with z.open(info, "w") as out, path.open("rb") as src:
                shutil.copyfileobj(src, out, 1 << 20)
    print(f"{archive.stat().st_size:,} bytes", flush=True)


def build(cache, dest, targets, offline, *, builder=False):
    main, projector = caramel.models(cache, offline=offline)
    names, full = caramel.voice_info(main, projector)
    dest.mkdir(parents=True, exist_ok=False)
    for target in targets:
        print("Adding", target, flush=True)
        include_runtime(cache, target, dest, offline)
    (dest / "models").mkdir()
    for model in (main, projector):
        shutil.copyfile(model, dest / "models" / model.name)
    (dest / "licenses").mkdir()
    for name in ("LICENSE", "NOTICE", "LICENSE.ggml", "CREDITS.md", "runtimes.json", "weights.json"):
        shutil.copyfile(ROOT / name, dest / "licenses" / name)
    shutil.copyfile(SOURCE / "THIRD_PARTY_LLAMA.txt", dest / "licenses" / "THIRD_PARTY_LLAMA.txt")
    shutil.copyfile(SOURCE / "START.txt", dest / "START HERE.txt")
    for filename in ("Caramel.cmd", "open.cmd"):
        where = dest if filename == "Caramel.cmd" else dest / "runtime"
        (where / filename).write_text((SOURCE / filename).read_text(), encoding="ascii", newline="\r\n")
    command = dest / "Caramel.command"
    command.write_text((SOURCE / command.name).read_text(), encoding="utf-8", newline="\n")
    command.chmod(0o755)
    caramel.serve_args(dest, names, full, 8172)
    (dest / "app").rename(dest / "editor")
    if builder:
        path = dest / "editor/index.html"
        link = '<a id="buildVoice" href="./make.html" target="_blank" rel="noopener">Build a voice ↗</a>'
        source = path.read_text(encoding="utf-8")
        source = source.replace(
            '<span class="small"><i class="dot">', link + '<span class="small"><i class="dot">'
        )
        path.write_text(source, encoding="utf-8", newline="\n")
    checksums(dest)
    print(f"Complete folder at {dest}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--cache", type=Path, default=Path("caramel-models"))
    parser.add_argument("--platform", choices=["all", "current", *caramel.RUNTIMES], default="all")
    parser.add_argument("--zip", type=Path)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument(
        "--builder-base", action="store_true", help="Prepare the full input to builder/package.py"
    )
    args = parser.parse_args()
    if args.platform == "all":
        platforms = list(caramel.RUNTIMES)
    else:
        platforms = [caramel.detect() if args.platform == "current" else args.platform]
    if args.zip and args.zip.resolve().is_relative_to(args.folder.resolve()):
        parser.error("Keep the ZIP outside the bundle directory.")
    if args.builder_base and args.platform != "all":
        parser.error("The builder needs all desktop targets.")
    build(args.cache, args.folder, platforms, args.offline, builder=args.builder_base)
    if args.zip:
        bundle(args.folder, args.zip)


if __name__ == "__main__":
    main()
