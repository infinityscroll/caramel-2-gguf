"""Build the import-free WORLD analyzer from the PyWORLD source distribution."""

import argparse
import hashlib
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
URL = "https://files.pythonhosted.org/packages/source/p/pyworld/pyworld-0.3.5.tar.gz"
SHA256 = "1b93e53cddb67a0e4faa34d6cf919ac6c662feb1c8c0ed901d71b595ab396aa3"
UNITS = ("dio", "cheaptrick", "stonemask", "d4c", "common", "matlabfunctions", "fft")


def build(args, temp):
    archive = args.source
    if archive is None:
        archive = temp / "pyworld-0.3.5.tar.gz"
        with urllib.request.urlopen(URL, timeout=60) as response:
            archive.write_bytes(response.read())
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise SystemExit("Unexpected PyWORLD source digest")
    with tarfile.open(archive) as package:
        package.extractall(temp, filter="data")
    world = temp / "pyworld-0.3.5/lib/World"
    if (world / "LICENSE.txt").read_bytes() != (HERE / "LICENSE.world").read_bytes():
        raise SystemExit("Unexpected WORLD license")
    version = subprocess.check_output([args.zig, "version"], text=True).strip()
    if version != "0.14.1":
        raise SystemExit("This build uses Zig 0.14.1")
    source = world / "src"
    target = temp / "world.wasm"
    subprocess.run(
        [
            args.zig,
            "c++",
            "-target",
            "wasm32-wasi",
            "-mexec-model=reactor",
            "-std=c++17",
            "-O3",
            "-fno-exceptions",
            "-fno-rtti",
            "-Wl,--strip-all",
            "-Wl,--max-memory=134217728",
            "-Wl,--export=input",
            "-Wl,--export=analyze",
            "-I" + str(source),
            HERE / "world.cpp",
            *(source / (name + ".cpp") for name in UNITS),
            "-o",
            target,
        ],
        check=True,
    )
    data = target.read_bytes()
    args.output.write_bytes(data)
    print(f"{hashlib.sha256(data).hexdigest()}  {args.output}  {len(data)} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Local pyworld-0.3.5.tar.gz for offline builds")
    parser.add_argument("--zig", default="zig")
    parser.add_argument("--output", type=Path, default=HERE / "world.wasm")
    with tempfile.TemporaryDirectory() as folder:
        build(parser.parse_args(), Path(folder))
