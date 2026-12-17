#!/usr/bin/env python3
"""Exercise the untouched llama.cpp distribution on a real runner with public weights.

Uses the Python standard library only. Downloads are verified before they are
unpacked or opened by the native runtime. Requires Python 3.12+ to unpack tar.
"""

from __future__ import annotations

import argparse
import base64
import http.client
import json
import math
import os
import platform
import socket
import struct
import subprocess
import sys
import time
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import caramel  # noqa: E402

PROMPTS = {
    "cli": "The train leaves in ten minutes.",
    "server": "I saved you a seat by the window.",
    "reference": "Please look out the window. We are flying over the mountains.",
}


def inspect_audio(samples, rate):
    if not (rate == 48000 and rate / 2 < len(samples) < rate * 10):
        raise ValueError(f"Unexpected length {len(samples)} @ {rate}")
    if not all(math.isfinite(x) for x in samples):
        raise ValueError("Non-finite output")
    level = math.sqrt(sum(v * v for v in samples) / len(samples))
    if not 0.001 < level < 0.55:
        raise ValueError(f"Unexpected RMS {level}")
    return {"duration": len(samples) / rate, "rate": rate, "rms": round(level, 5)}


def inspect_wav(path):
    # llama-tts writes a canonical mono IEEE float WAV. Accept PCM16 as well.
    data = path.read_bytes()
    if len(data) < 44 or data[:4] != b"RIFF" or data[8:16] != b"WAVEfmt " or data[36:40] != b"data":
        raise ValueError("Unexpected WAV header")
    fmt, channels, rate = struct.unpack_from("<HHI", data, 20)
    bits = struct.unpack_from("<H", data, 34)[0]
    if channels != 1 or (fmt, bits) not in ((3, 32), (1, 16)):
        raise ValueError("Unexpected audio encoding")
    code, scale = ("<f", 1) if fmt == 3 else ("<h", 32768)
    return inspect_audio([v / scale for (v,) in struct.iter_unpack(code, data[44:])], rate)


def request(port, output, *, reference=False, personal=False):
    payload = {
        "model": "caramel-2",
        "voice": "captain" if personal else ("reference" if reference else "emil"),
        "input": "We will be landing in San Francisco in about ten minutes."
        if personal
        else PROMPTS["reference" if reference else "server"],
        "seed": 42,
        "response_format": "pcm",
        "stream_format": "audio",
        "n_predict": 45,
    }
    if reference:
        payload["speaker_ref_b64"] = base64.b64encode((ROOT / "voices/captain.wav").read_bytes()).decode()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=480)
    try:
        conn.request("POST", "/v1/audio/speech", json.dumps(payload), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200 or "rate=48000" not in response.getheader("Content-Type", ""):
            raise RuntimeError(f"Unexpected HTTP {response.status} from speech API. {response.read(200)!r}")
        data = response.read(2 * 48000 * 11)
    finally:
        conn.close()
    with wave.open(str(output), "wb") as f:
        f.setparams((1, 2, 48000, 0, "NONE", "uncompressed"))
        f.writeframes(data)
    return inspect_wav(output)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--runtime", help="Platform suffix of the upstream binary archive")
    ap.add_argument("--bin", type=Path, help="Use this extracted llama.cpp directory")
    ap.add_argument("--weights", type=Path)
    ap.add_argument("--work", type=Path, default=Path("build/smoke"))
    ap.add_argument("--output", type=Path, default=Path("build/audio"))
    args = ap.parse_args()
    if not args.bin and not args.runtime:
        ap.error("Choose --runtime or --bin")
    args.work.mkdir(exist_ok=True, parents=True)
    args.output.mkdir(exist_ok=False, parents=True)
    if args.runtime and args.runtime != caramel.detect():
        raise ValueError(f"Expected {args.runtime}, detected {caramel.detect()}")
    binaries = args.bin or caramel.runtime(args.work, args.runtime, args.work / "runtime")
    main_file, projector = caramel.models(args.weights or args.work)
    ext = ".exe" if os.name == "nt" else ""
    cli, srv = [binaries / ("llama-" + name + ext) for name in ("tts", "server")]
    args_model = caramel.arguments(main_file, projector, cpu=True)
    os.environ["LLAMA_CACHE"] = str(args.work.resolve())
    version = subprocess.run([cli, "--version"], capture_output=True, text=True, check=True, timeout=60)
    results = {
        "version": (version.stdout + version.stderr).strip(),
        "system": platform.platform(),
        "machine": platform.machine(),
        "expected": PROMPTS,
    }
    print(results, flush=True)
    wav = args.output / "cli.wav"
    subprocess.run(
        [
            sys.executable,
            ROOT / "caramel.py",
            "--offline",
            "--cpu",
            "--bin-dir",
            binaries,
            "--cache",
            args.weights or args.work,
            PROMPTS["cli"],
            "-o",
            wav,
        ],
        timeout=480,
        check=True,
    )
    results["cli"] = inspect_wav(wav)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    names, full = caramel.voice_info(main_file, projector)
    if names != ["ada", "emil", "sage"] or not full:
        raise ValueError("Unexpected release metadata")
    server_options = caramel.serve_args(args.work, names, full, port)
    proc = subprocess.Popen([srv, *args_model, *server_options])
    try:
        deadline = time.monotonic() + 180
        while proc.poll() is None and time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=3) as r:
                    if r.status == 200:
                        break
            except OSError:
                time.sleep(0.5)
        else:
            raise TimeoutError("Server did not become ready")
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as r:
            if b"What should I say?" not in r.read():
                raise ValueError("Missing local editor")
        results["server"] = request(port, args.output / "server.wav")
        results["reference"] = request(port, args.output / "reference.wav", reference=True)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
    print(json.dumps(results, indent=2))
    (args.output / "result.json").write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
