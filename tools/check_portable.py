#!/usr/bin/env python3
"""Launch the extracted product and obtain actual speech from its offline API."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import signal
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

import smoke


def verify(directory):
    for line in (directory / "SHA256SUMS").read_text().splitlines():
        expected, path = line.split("  ", 1)
        with (directory / path).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError(f"Invalid file: {path}")


def run(folder, out):
    print(f"Checking the archive contents on a {os.cpu_count()}-CPU host", flush=True)
    verify(folder)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 8172))
    out.mkdir(parents=True, exist_ok=False)
    win = os.name == "nt"
    if win:
        command = [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", "Caramel.cmd", "--no-browser"]
    else:
        command = ["./Caramel.command", "--no-browser"]
    started = time.monotonic()
    proc = subprocess.Popen(command, cwd=folder, start_new_session=not win)
    try:
        for _ in range(360):
            if proc.poll() is not None:
                raise RuntimeError(f"Launcher exited with {proc.returncode}")
            try:
                with urllib.request.urlopen("http://127.0.0.1:8172/health", timeout=3) as r:
                    if r.status == 200:
                        break
            except OSError:
                time.sleep(0.5)
        else:
            raise TimeoutError("The editor never became ready")
        with urllib.request.urlopen("http://127.0.0.1:8172/", timeout=5) as r:
            if b"Caramel-2" not in r.read():
                raise ValueError("Missing editor")
        print(f"Ready after {time.monotonic() - started:.2f}s", flush=True)
        checks = {}
        for name in ("preset", "reference"):
            t = time.monotonic()
            checks[name] = smoke.request(8172, out / f"{name}.wav", reference=name == "reference")
            print(f"{name} finished in {time.monotonic() - t:.2f}s", flush=True)
        print(checks, flush=True)
        (out / "checks.json").write_text(json.dumps(checks, indent=2) + "\n")
    finally:
        if proc.poll() is None:
            if win:
                subprocess.run(["taskkill", "/pid", str(proc.pid), "/t", "/f"], check=False)
            else:
                os.killpg(proc.pid, signal.SIGINT)
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--output", type=Path, default=Path("build/desktop-audio"))
    args = p.parse_args()
    run(args.folder.resolve(), args.output)
