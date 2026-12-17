#!/usr/bin/env python3
"""Measure a local, unmodified llama-server via the OpenAI-compatible streaming endpoint."""

from __future__ import annotations

import argparse
import base64
import hashlib
import http.client
import json
import re
import statistics
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RATE = 48000
REQUEST_BYTES = 4096
VOICES = ("ada", "emil", "sage")


def synthesize(port, payload):
    encoded = json.dumps(payload).encode()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=300)
    try:
        tick = time.perf_counter()
        conn.request("POST", "/v1/audio/speech", encoded, {"Content-Type": "application/json"})
        r = conn.getresponse()
        if r.status != 200:
            raise RuntimeError(f"Speech endpoint returned HTTP {r.status} {r.read(512)!r}")
        mime = r.getheader("Content-Type", "")
        if "audio/pcm" not in mime or "rate=48000" not in mime or "bits=16" not in mime:
            raise ValueError(f"Expected 48 kHz PCM16 but received {mime!r}. Check the llama.cpp build.")
        data = bytearray(r.read(REQUEST_BYTES))
        first = time.perf_counter() - tick
        while piece := r.read(32768):
            data.extend(piece)
            if len(data) > 120 * RATE * 2:
                raise ValueError("Unexpectedly long response")
        elapsed = time.perf_counter() - tick
    finally:
        conn.close()
    if len(data) < REQUEST_BYTES or len(data) % 2 or not any(data):
        raise ValueError("Invalid audio response")
    return data, first, elapsed


def summarize(rows):
    duration = sum(r["duration"] for r in rows)
    elapsed = sum(r["elapsed"] for r in rows)
    return {
        "clips": len(rows),
        "audio_s": round(duration, 3),
        "wall_s": round(elapsed, 3),
        "realtime": round(duration / elapsed, 3),
        "first_pcm_median_ms": round(1000 * statistics.median(r["first"] for r in rows), 2),
        "first_pcm_bytes": REQUEST_BYTES,
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--mode", choices=("baked", "reference", "plain", "rows-only"), default="baked")
    p.add_argument("--lines", type=Path, default=ROOT / "lines.txt")
    p.add_argument("--limit", type=int)
    p.add_argument("--steps", type=int, default=10)
    p.add_argument("--cfg", type=float, default=2)
    p.add_argument("--voices", nargs="+", default=list(VOICES))
    p.add_argument("output", type=Path)
    args = p.parse_args()
    if not all(re.fullmatch("[a-z][a-z0-9_-]{0,23}", v) for v in args.voices):
        p.error("Invalid voice name")
    texts = args.lines.read_text(encoding="utf-8").splitlines()[: args.limit]
    if not texts or not all(texts):
        p.error("Use a nonempty prompt suite, one line per prompt.")
    conn = http.client.HTTPConnection("127.0.0.1", args.port, timeout=10)
    conn.request("GET", "/props")
    props = json.load(conn.getresponse())
    conn.close()
    args.output.mkdir(parents=True, exist_ok=False)
    refs = {}
    if args.mode in ("reference", "plain"):
        for v in args.voices:
            wav = ROOT.parent / "voices" / f"{v}.wav"
            refs[v] = base64.b64encode(wav.read_bytes()).decode("ascii")

    def payload(text, speaker, seed):
        body = dict(
            input=text,
            model="caramel-2",
            response_format="pcm",
            stream_format="audio",
            seed=seed,
            flow_steps=args.steps,
            cfg_scale=args.cfg,
        )
        if args.mode in ("baked", "rows-only"):
            body["voice"] = speaker
        else:
            body["speaker_ref_b64"] = refs[speaker]
            if args.mode == "reference":
                body["voice"] = "reference"
        return body

    print(f"Running {args.mode} on {props.get('build_info')}", flush=True)
    synthesize(args.port, payload("Can you hear me clearly?", args.voices[0], 155))
    rows = []
    for i, text in enumerate(texts):
        seed = 13579 + 1097 * i
        for speaker in args.voices:
            data, first, elapsed = synthesize(args.port, payload(text, speaker, seed))
            name = f"{i + 1:02}-{speaker}.wav"
            with wave.open(str(args.output / name), "wb") as f:
                f.setparams((1, 2, RATE, 0, "NONE", "uncompressed"))
                f.writeframes(data)
            duration = len(data) / (2 * RATE)
            row = dict(
                file=name,
                text=text,
                voice=speaker,
                seed=seed,
                first=round(first, 6),
                elapsed=round(elapsed, 6),
                duration=round(duration, 6),
            )
            rows.append(row)
            print(name, f"{first * 1000:.0f} ms to PCM, {duration / elapsed:.2f}x", flush=True)
    report = dict(
        build=props.get("build_info"),
        mode=args.mode,
        steps=args.steps,
        cfg=args.cfg,
        prompts_sha256=hashlib.sha256(args.lines.read_bytes()).hexdigest(),
        results=summarize(rows),
        trials=rows,
    )
    (args.output / "run.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(report["results"])


if __name__ == "__main__":
    main()
