"""Run the 20 Caramel English prompts in Node, then apply the repository scorer."""

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--repo", type=Path, required=True)
parser.add_argument("--decoder", type=Path, required=True)
parser.add_argument("--whisper", type=Path, required=True)
parser.add_argument("--wespeaker", type=Path, required=True)
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("models", nargs="+", type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.repo / "bench"))
import score  # noqa: E402

score.NAMES = ("captain", "ada", "emil", "rory", "sage")
output = []
for model in args.models:
    if model.stem not in score.NAMES:
        parser.error("Supply captain.bin or ada.bin")
    folder = args.out / model.stem
    subprocess.run(
        [
            "node",
            Path(__file__).with_name("render.cjs"),
            args.decoder,
            model,
            args.repo / "bench/lines.txt",
            folder,
        ],
        check=True,
    )
    meta = folder / "run.json"
    result = json.loads(meta.read_text())
    for item in result["trials"]:
        item["voice"] = model.stem
    elapsed = sum(x["elapsed"] for x in result["trials"])
    seconds = sum(x["seconds"] for x in result["trials"])
    result.update(
        elapsed_ms=elapsed,
        generated_seconds=seconds,
        model_sha256=hashlib.sha256(model.read_bytes()).hexdigest(),
    )
    print(
        model.stem,
        len(result["trials"]),
        round(seconds, 2),
        "seconds in",
        round(elapsed),
        "ms",
    )
    meta.write_text(json.dumps(result, indent=2))
    output.append(str(folder))
sys.argv = [
    sys.argv[0],
    "--whisper",
    str(args.whisper),
    "--wespeaker",
    str(args.wespeaker),
    *output,
]
score.main()
