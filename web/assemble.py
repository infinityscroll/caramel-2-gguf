"""Package the offline browser studio and the voice-only template."""

import hashlib
import json
from base64 import b64encode
from pathlib import Path
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
TOOLS = ROOT / "builder"


def b64(b):
    return b64encode(b).decode("ascii")


def studio_compiler():
    """Expose the fitter on encoded rows without changing Desktop 0.2.0's pinned compiler."""
    src = (TOOLS / "inference.js").read_text(encoding="utf-8")
    entry = "    return function compile(signal) {"
    if src.count(entry) != 1:
        raise ValueError("Review the shared encoder entry point.")
    extension = """
      if (signal instanceof Uint8Array) {
        top = base;
        return { embeddings: signal, fusion: adapt(contexts(signal)) };
      }"""
    return src.replace(entry, entry + extension)


def worker(template="", read_zip=False):
    out = ['"use strict";']
    if read_zip:
        out.extend(
            [
                "globalThis.CarPackage = " + (TOOLS / "desktop.json").read_text(encoding="utf-8") + ";",
                (TOOLS / "archive.js").read_text(encoding="utf-8"),
            ]
        )
    out.append((TOOLS / "gguf.js").read_text(encoding="utf-8"))
    if template:
        payload = {
            k: b64((TOOLS / f"{n}.wasm").read_bytes()) for k, n in [("simd", "fused"), ("strict", "core")]
        }
        payload["personal"] = b64(template.encode("utf-8"))
        out.append("const Assets=" + json.dumps(payload, separators=(",", ":")) + ";")
        out.append((TOOLS / "calibration.js").read_text(encoding="utf-8"))
        out.append(studio_compiler())
    out.append((HERE / "bundle/worker.js").read_text(encoding="utf-8"))
    return "\n".join(out).replace("</script", "<\\/script")


def embed(dest, header, files):
    with dest.open("xb") as fp:
        fp.write(header.encode("utf-8"))
        for i, b in enumerate(files):
            fp.write(f"<script>Caramel.begin({i},{len(b)})</script>\n".encode("ascii"))
            chunk = 3 * 1024 * 1024
            for k in range(0, len(b), chunk):
                fp.write(b'<script type="application/octet-stream">')
                fp.write(b64encode(b[k : k + chunk]))
                fp.write(b"</script><script>Caramel.push()</script>\n")
        fp.write(b"<script>Caramel.open()</script></body></html>\n")
    print(dest.name, dest.stat().st_size)


def page(personal="", chooser=False):
    src = (HERE / "shell.html").read_text(encoding="utf-8")
    if not personal:
        src = src[: src.index('<button id="openCard"')] + src[src.index('<div class="grille"') :]
        src = (
            src[: src.index('<button class="text emphasis" id="saveCard"')]
            + src[src.index('<button class="text emphasis" id="exportVoice"') :]
        )
        src = src[: src.index('<dialog id="capture"')] + src[src.index('<dialog id="work"') :]
    name = "app" if personal else "personal"
    program = (HERE / f"bundle/{name}.js").read_text(encoding="utf-8")
    if personal:
        program = program.replace("__CAPTAIN__", b64((ROOT / "voices/captain.wav").read_bytes()))
    elif "__CAPTAIN__" in program or "getUserMedia" in program:
        raise ValueError("A standalone voice must omit the sample and recorder.")
    style = (HERE / "theme.css").read_text(encoding="utf-8")
    logo = (ROOT / "docs/mark.svg").read_bytes()
    license_text = (HERE / "CREDITS.txt").read_text(encoding="utf-8")
    for f in [
        ROOT / "NOTICE",
        ROOT / "LICENSE",
        ROOT / "LICENSE.ggml",
        HERE / "LICENSE.mlx",
        ROOT / "docs/fonts/OFL.txt",
    ]:
        license_text += "\n\n" + f.name + "\n\n" + f.read_text(encoding="utf-8")
    for key, value in dict(
        LOGO=b64(logo),
        STYLE=style.replace("__FONT__", b64((ROOT / "docs/fonts/geist.woff2").read_bytes())),
        LICENSES=license_text,
        WORKER=worker(personal, chooser),
        APP=program,
    ).items():
        if "</script" in value.lower():
            raise ValueError("Unsafe inline script terminator")
        src = src.replace("__" + key + "__", value)
    return src


def headers():
    personal = page()
    return (
        page(personal),
        page(personal, True) + "<script>Caramel.promptZip()</script></body></html>\n",
        personal,
    )


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser()
    p.add_argument("--check", action="store_true")
    p.add_argument("--zip", type=Path)
    p.add_argument("--output", type=Path)
    p.add_argument("--site", type=Path, default=ROOT / "docs/studio.html")
    args = p.parse_args()
    studio, chooser, personal = headers()
    if args.check:
        if args.site.read_bytes() != chooser.encode("utf-8"):
            raise ValueError("Regenerate the small in-browser player")
    else:
        args.site.write_bytes(chooser.encode("utf-8"))
    if args.output and not args.zip:
        p.error("Use --zip with --output.")
    if args.zip:
        if not args.output:
            p.error("Use --output for the self-contained file.")
        if args.output.exists():
            raise FileExistsError(args.output)
        with args.zip.open("rb") as fp:
            if (
                hashlib.file_digest(fp, "sha256").hexdigest()
                != "d1e208574922531aa56968a7b8ee5a064b751659e489892e50cb9f857c577357"
            ):
                raise ValueError("Use the official v0.2.0 Desktop ZIP.")
        with ZipFile(args.zip) as z:
            embed(
                args.output,
                studio,
                [z.read("Caramel-2/models/" + s + "caramel-2-Q4_0.gguf") for s in ["", "mmproj-"]],
            )
