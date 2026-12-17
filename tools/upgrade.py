"""Upgrade the original Desktop 0.1.0 ZIP to exactly 0.2.0, offline."""

import argparse
import hashlib
from pathlib import Path

OLD = "27876fcaa5be1325c0032e89bdc036bbbb6aec9d84a9ca39785c97492b1a6910"
NEW = "d1e208574922531aa56968a7b8ee5a064b751659e489892e50cb9f857c577357"
PATCH = "610b6015c6384f3689f151a83f868b7c00942069a67d9c5bfd202cb5030bf8d3"
DELTA = Path(__file__).with_name("Desktop-0.1-to-0.2.patch")
# Unchanged local ZIP records span [licenses/CREDITS.md, end of runtime/).
# No recompression. The update carries only the new head, builder and index.
START = 13_809
END = 988_900_047
HEAD = 14_149


def upgrade(previous, destination, patch=DELTA):
    if patch.stat().st_size != 234_563 or previous.stat().st_size != 988_909_827:
        raise ValueError("Expected the original Desktop v0.1.0 ZIP and 234,563-byte patch.")
    delta = patch.read_bytes()
    if hashlib.sha256(delta).hexdigest() != PATCH:
        raise ValueError("Incorrect patch checksum.")
    with previous.open("rb") as old:
        if hashlib.file_digest(old, "sha256").hexdigest() != OLD:
            raise ValueError("Incorrect Desktop v0.1.0 checksum.")
        old.seek(START)
        with destination.open("xb") as out:
            try:
                out.write(delta[:HEAD])
                remaining = END - START
                while remaining:
                    chunk = old.read(min(remaining, 4 << 20))
                    if not chunk:
                        raise EOFError("Input was truncated.")
                    out.write(chunk)
                    remaining -= len(chunk)
                out.write(delta[HEAD:])
                out.flush()
                with destination.open("rb") as check:
                    if hashlib.file_digest(check, "sha256").hexdigest() != NEW:
                        raise ValueError("Incorrect Desktop v0.2.0 checksum.")
            except BaseException:
                out.close()
                destination.unlink(missing_ok=True)
                raise
    return NEW


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("previous", type=Path, help="Original Caramel-2-Desktop.zip from v0.1.0")
    cli.add_argument("destination", type=Path, help="A new ZIP path, separate from your input")
    options = cli.parse_args()
    print(upgrade(options.previous, options.destination), options.destination)
