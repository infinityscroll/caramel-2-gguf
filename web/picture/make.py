"""Build the offline talking pictures from local JavaScript, model weights and fonts."""

import argparse
import base64
import hashlib
import re
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TINY_SHA = "fd9fc8130fe93291440e2f7d3ddd91a4cde7082d715ddc30dc6e68080a2a9be1"
VOICES = ("TinyVoice", "Captain", "Ada", "Pocket", "Natural")


def text(path):
    return path.read_text(encoding="utf-8")


def b64(data):
    return base64.b64encode(data).decode("ascii")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def voice_model(voice, lite, weights):
    if voice == "Natural":
        worker = (ROOT / "docs/natural.js").read_bytes()
        loader = text(HERE / "natural-loader.js").replace("@WORKER@", b64(worker))
        return HERE.parent / "natural", loader, "NaturalVoice", [f"Worker SHA256 {sha(worker)}"]
    if voice == "TinyVoice":
        folder = HERE / "tiny"
        source = (folder / "tiny.js").read_bytes()
        if sha(source) != TINY_SHA:
            raise ValueError("Unexpected TinyVoice runtime. Check its provenance and license.")
        return (
            folder,
            source.decode("utf-8"),
            voice,
            [f"TinyVoice runtime SHA256 {TINY_SHA}"],
        )

    if voice == "Pocket":
        source = text(lite / "decoder.js")
        if "var size = 745776;" not in source or source.count("var text = null;") != 1:
            raise ValueError("Expected the uninitialized Pocket decoder.")
        runtime = source + "\n" + text(HERE / "pocket-loader.js")
        return lite, runtime, "PocketVoice", [f"Decoder SHA256 {sha(source.encode())}"]

    # The shared decoder stores the neural net separately on the website.
    # Fill its existing lazy initializer with this voice's base64 weight bytes.
    raw = (weights / f"{voice.lower()}.bin").read_bytes()
    source = text(lite / "decoder.js")
    symbol = re.search(r"var (\w+) = \(function \(\) \{", source)
    if not symbol or source.count("var text = null;") != 1 or f"var size = {len(raw)};" not in source:
        raise ValueError(f"Unexpected decoder format or weight size for {voice}.")
    credits = [
        f"{voice} weights SHA256 {sha(raw)}",
        f"Decoder SHA256 {sha(source.encode())}",
    ]
    code = source.replace("var text = null;", f'var text = "{b64(raw)}";')
    return lite, code, symbol[1], credits


def build(voice, lite, weights, fonts):
    folder, runtime, symbol, credits = voice_model(voice, lite, weights)
    pocket = voice == "Pocket"
    natural = voice == "Natural"
    notice = HERE / "POCKET-NOTICE" if pocket else folder / "NOTICE"
    licenses = [notice, folder / "LICENSE", folder / "LICENSE.cmudict"]
    if natural:
        licenses = [ROOT / "docs/natural/NOTICES.txt"]
    for path in [*licenses, fonts / "OFL.txt"]:
        credits.append(f"{path.name}\n{text(path)}")
    font = b64((fonts / "geist.woff2").read_bytes())
    css = text(HERE / "style.css").replace("@FONT@", font)
    brand = "Voice" if voice == "TinyVoice" else voice
    script = text(HERE / "prefill.js") + text(HERE / "player.js")
    parts = {
        "BRAND": brand,
        "MODEL": '<metadata id="pocket-model" data-bytes="745776"/>\n  ' if pocket else "",
        "CAPTION": "Personal · synthetic" if pocket else f"{voice} · English · 24 kHz",
        "TIP": (
            "Anyone with this file can reuse your private voice."
            if pocket
            else "Save SVG keeps your text and voice in a new image."
        ),
        "ENGINE": voice,
        "LICENSES": "\n\n".join(credits),
        "GROOVES": "".join(
            f"M-{r} 0a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 -{2 * r} 0" for r in range(68, 150, 3)
        ),
        "STYLE": css,
        "LINE": "I’m a picture.&#10;I can talk.",
        "RUNTIME": runtime,
        "SCRIPT": script.replace("@ENGINE@", symbol).replace("@BRAND@", brand),
    }
    if natural:
        parts["MODEL"] = '<metadata id="natural-model"/>\n  '
        parts["ENGINE"] = "KittenTTS 2 Nano"
        parts["CAPTION"] = '<tspan id="voiceName">Natural · English · 24 kHz</tspan>'
    if any("]]>" in s for s in parts.values()):
        raise ValueError("Unexpected end of CDATA in source")
    xml = re.sub(r"@([A-Z]+)@", lambda m: parts[m[1]], text(HERE / "picture.svg.in"))
    data = xml.encode("utf-8")
    ET.fromstring(data)
    if voice == "TinyVoice" and len(data) >= 1_500_000:
        raise ValueError("Voice.svg exceeds the 1.5 MB limit.")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--voice", choices=(*VOICES, "all"), default="TinyVoice")
    parser.add_argument("--lite-dir", type=Path, default=ROOT / "web/lite")
    parser.add_argument("--weights-dir", type=Path, default=ROOT / "build/lite")
    parser.add_argument("--fonts", type=Path, default=ROOT / "docs/fonts")
    parser.add_argument("--docs", type=Path, default=ROOT / "docs")
    parser.add_argument("--check", action="store_true", help="Verify exact output without writing files")
    args = parser.parse_args()
    for voice in VOICES if args.voice == "all" else (args.voice,):
        names = {"TinyVoice": "Voice.svg", "Pocket": "Pocket.txt", "Natural": "Natural.txt"}
        target = args.docs / names.get(voice, f"cards/{voice}.svg")
        data = build(voice, args.lite_dir, args.weights_dir, args.fonts)
        if args.check:
            if target.read_bytes() != data:
                raise SystemExit(f"Stale artifact: {target}")
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        print(target, len(data), "bytes", sha(data))


if __name__ == "__main__":
    main()
