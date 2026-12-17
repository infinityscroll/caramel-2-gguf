"""Make each A/B comparison a single playable file, even on mobile browsers."""

from __future__ import annotations

import array
import json
import subprocess
import sys
import wave
from pathlib import Path

OUTPUT = Path(__file__).resolve().parents[1] / "docs" / "audio"
RATE = 48000
GAP = int(RATE * 0.22)


def preview(voice):
    src = OUTPUT / (voice + "-ref.wav")
    a = subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", src, "-ar", str(RATE), "-ac", "1", "-f", "s16le", "-"]
    )
    generated = "html-airport.wav" if voice == "captain" else voice + ".wav"
    with wave.open(str(OUTPUT / generated), "rb") as f:
        assert (f.getnchannels(), f.getframerate(), f.getsampwidth()) == (1, RATE, 2)
        b = f.readframes(f.getnframes())
    pcm = a + bytes(GAP * 2) + b
    filename = "captain-html.wav" if voice == "captain" else voice + "-both.wav"
    with wave.open(str(OUTPUT / filename), "wb") as f:
        f.setparams((1, 2, RATE, 0, "NONE", "uncompressed"))
        f.writeframes(pcm)
    data = array.array("h", pcm)
    if sys.byteorder != "little":
        data.byteswap()
    count = 112
    block = len(data) // count
    peaks = [max(map(abs, data[i * block : (i + 1) * block])) for i in range(count)]
    return {
        "a": len(a) / (RATE * 2),
        "start": (len(a) // 2 + GAP) / RATE,
        "duration": len(data) / RATE,
        "wave": [round((x / max(peaks)) ** 0.65 * 100) for x in peaks],
    }


if __name__ == "__main__":
    recordings = {voice: preview(voice) for voice in ("captain", "ada", "emil", "sage")}
    (OUTPUT / "waves.js").write_text("window.tapes = " + json.dumps(recordings) + ";\n", encoding="utf-8")
