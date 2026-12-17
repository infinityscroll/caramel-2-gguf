"""Export the listening test from the scored runs. Only MP3 previews need FFmpeg."""

from __future__ import annotations

import argparse
import json
import subprocess
import wave
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODES = ("baked", "reference", "fast")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Directory containing baked/, reference/ and fast/.")
    parser.add_argument("--site", type=Path, help="Write compressed listening previews into this directory.")
    parser.add_argument("--zip", type=Path, help="Write a new archive of raw audio and scores.")
    parser.add_argument("--all", action="store_true", help="Include all desktop and web groups (420 clips).")
    parser.add_argument("--html-only", action="store_true", help="Package only the two browser groups.")
    args = parser.parse_args()
    web = ("html-fast", "html-detail")
    if args.html_only and args.all:
        parser.error("Choose one of --html-only or --all.")
    modes = (*MODES, "personal", "rows-only", *web) if args.all else web if args.html_only else MODES
    if not args.zip and not args.site:
        parser.error("Specify --zip, --site or both.")
    items = {}
    paths = {name: ROOT / name for name in ("LICENSE", "NOTICE")}
    for mode in modes:
        path = args.root / mode / "scored.json"
        paths[mode + "/scored.json"] = path
        report = json.loads(path.read_text())
        for row in report["trials"]:
            stem = Path(row["file"]).stem
            index, voice = stem.split("-", 1)
            assert stem + ".wav" == row["file"] and voice == row["voice"] and index.isdecimal()
            wav = path.parent / row["file"]
            with wave.open(str(wav), "rb") as f:
                assert (f.getframerate(), f.getnchannels(), f.getsampwidth()) == (48000, 1, 2)
                assert abs(f.getnframes() / 48000 - row["duration"]) < 1e-5
            paths[mode + "/" + row["file"]] = wav
            item = items.setdefault(stem, {"text": row["text"], "seed": row["seed"]})
            assert item["text"] == row["text"] and item["seed"] == row["seed"]
            item[mode] = {
                "first": round(row["first"] * 1000),
                "duration": row["duration"],
                "edits": row["edits"],
                "heard": row["heard"],
                "closest": row["closest"],
            }
            if args.site:
                target = args.site / "samples" / mode / (stem + ".mp3")
                target.parent.mkdir(parents=True, exist_ok=True)
                subprocess.run(
                    [
                        "ffmpeg",
                        "-nostdin",
                        "-v",
                        "error",
                        "-y",
                        "-i",
                        wav,
                        "-c:a",
                        "libmp3lame",
                        "-b:a",
                        "80k",
                        "-map_metadata",
                        "-1",
                        target,
                    ],
                    check=True,
                )
    assert len(items) == 60 and all(set(modes).issubset(row) for row in items.values())
    if args.site:
        (args.site / "samples.js").write_text(
            "window.caramelSamples = " + json.dumps(items, indent=2, sort_keys=True) + ";\n", encoding="utf-8"
        )
    if args.zip:
        with zipfile.ZipFile(args.zip, mode="x", compression=zipfile.ZIP_DEFLATED) as dest:
            for name, path in paths.items():
                dest.write(path, name)


if __name__ == "__main__":
    main()
