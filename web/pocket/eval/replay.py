"""Synthesize four new lines with each packet and run the local benchmark."""

import argparse
import base64
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--whisper", type=Path, required=True)
parser.add_argument("--wespeaker", type=Path, required=True)
parser.add_argument("--out", type=Path, default=HERE.parent / "build/eval")
parser.add_argument("--model", type=Path, default=REPO / "docs/transfer.bin")
args = parser.parse_args()
sys.path.insert(0, str(REPO / "bench"))
import score  # noqa: E402

if hashlib.sha256(args.wespeaker.read_bytes()).hexdigest() != score.WE_HASH:
    parser.error("Unexpected WeSpeaker checkpoint, see bench/README.md")
subprocess.run(["node", HERE / "render.cjs", args.out, args.model], check=True)
voices = json.loads((HERE / "voices.json").read_text())
score.NAMES = tuple(voices["packet"])
reference = np.stack([np.frombuffer(base64.b64decode(voices["reference"][key]), "<f4") for key in score.NAMES])
asr = score.WhisperModel(
    str(args.whisper),
    device="cpu",
    compute_type="int8",
    cpu_threads=2,
    local_files_only=True,
)
extractor = score.so.SpeakerEmbeddingExtractor(
    score.so.SpeakerEmbeddingExtractorConfig(
        model=str(args.wespeaker), num_threads=1, debug=False, provider="cpu"
    )
)


def embed(x):
    stream = extractor.create_stream()
    stream.accept_waveform(16000, x)
    stream.input_finished()
    v = np.asarray(extractor.compute(stream), "f4")
    return v / np.linalg.norm(v)


score.score(args.out, asr, embed, reference)
