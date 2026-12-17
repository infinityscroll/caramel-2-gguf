# How a voice fits in an image

[Try Voice.png](https://infinityscroll.github.io/caramel-2-gguf/) · [Compare recordings](https://infinityscroll.github.io/caramel-2-gguf/lab.html) · [Download the studio](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.3.0/Caramel.html) · [Get the original PNG](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.3.0/Captain.png) · [See 120 browser takes](../bench/html.md)

[![The synthetic Captain voice, encoded directly in the image](../docs/Captain.png)](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.3.0/Captain.png)

The pattern in this PNG holds all 39,168 bytes of the Captain’s quantized prompt. A fresh studio can recover them from the colors alone. The 1.28 GB HTML file holds the neural network. A PNG viewer shows the picture. Caramel.html turns it back into a speaker.

## What happens on this computer

1. **Encode once.** The [recorder](recorder.ts) decodes and trims audio, mixes to mono and resamples to 16 kHz. The [WebAssembly encoder](../builder/inference.js) produces an audio patch per 160 ms, followed by a local transformer and a projection. Each patch becomes one GGML Q4_0 row with 2,048 values. Two boundary tokens bracket the sequence.
2. **Print a card.** [card.ts](card.ts) maps the actual quantized rows to color indices. [print.ts](print.ts) writes an indexed PNG. The only chunks are IHDR, PLTE, IDAT and IEND. There is no attachment, link to a speaker database or embedded recording.
3. **Rebuild the voice.** [worker.ts](worker.ts) receives the verified rows, then regenerates a 16 MiB fusion matrix with the same [calibration](../builder/README.md) used for a recording. This accounts for most of the time to load the card. The original audio and encoder outputs before quantization are unnecessary. [bake.py](../bake.py) has an independent reader for the original PNG and can build a native GGUF pair.
4. **Speak.** [runtime.ts](runtime.ts) reads both quantized GGUFs. It repacks Q4/Q8 blocks for WebGPU and reverses the Q/K rotary layout on the backbone. The three built-in voices use the original fusion matrix with explicit audio rows. A fitted custom voice uses the same corrected half-precision matrix as the personal HTML and native export. The flow model and audio decoder stream 7,680 samples at a time. The [player](playback.ts) buffers on slower devices and exports 48 kHz mono WAV.

The first take starts at seed 42. Subsequent takes use fresh seeds. Fast uses [six calibrated evaluations per patch](https://github.com/infinityscroll/caramel-cast/blob/e35f7afda5474914364e59db46722c279f70a9dc/docs/sampler.md). The ten-step setting is another sampler. More steps can introduce more pronunciation errors.

## Pixel format, version 1

The original PNG is **1,056 × 580**. Coordinates start at zero. The colored rectangle starts at **x = 48, y = 233** and is 960 × 192. It contains 80 vertical strips, each 12 pixels wide. The bar silhouette is decorative. The colors carry the data.

- Read a strip left to right, top to bottom. A nibble `v` from 0 to 15 uses either RGB `(8+4v, 12+3v, 13+2v)` or `(192+4v, 38+9v, 4+6v)`. Both represent the same value. Pairs of pixels form bytes, low nibble first. A strip contains 1,152 bytes.
- Strip zero is the header. The remaining 79 strips contain the rows, repeated to fill the space. For row `i` starting at zero, read strip `1 + ceil(79*i/n)` where `n` is the row count.
- Each row has 64 GGML Q4_0 blocks, each with a little-endian half scale and 16 packed bytes. Keep the two boundary rows.
- A visual imprint is the first four bytes of the digest in uppercase hexadecimal. It detects accidental mix-ups. The digest cannot authenticate the identity or permission of a speaker.

| Header byte offsets, inclusive | Meaning |
| --- | --- |
| 0–7 | ASCII `CARAMEL1` |
| 8–23 | ASCII `36404103ff96fcec`, the full pair identifier |
| 24 | Total row count, 15–77 |
| 25 | Length of the ASCII name, 1–24 |
| 26–49 | Lowercase voice name, zero padded |
| 50–81 | SHA-256 over header bytes 0–49 followed by the recovered rows in order |
| 82–1151 | Reserved, zero |

The browser reads normalized RGB pixels and checks the checksum. The Python reader accepts the bounded, original indexed representation emitted here. Sending a card through an image compressor can change its pixels. Send the original file with the speaker’s permission. Treat it as sensitive voice data even if the source audio is absent.

## Verify the round trip

The shipped example came from [this synthetic clip](../voices/captain.wav). In the [screen recording](https://infinityscroll.github.io/caramel-2-gguf/#html), a fresh offline instance of desktop Chrome accepted an actual file drop from the first session. Making the voice took 11.37 s and loading the PNG took 7.71 s on one Apple M5. The video compresses both waits 6×, omits browser startup and uses the original WAV and the exported WAV at normal speed.

A separate [test](smoke.mjs) starts three offline Chrome processes. It saves a card and two GGUFs, restores the image and exports the personal HTML, then opens the personal file and generates two lines. The script checks network requests, WAV structure and voice lists. [verify_embed.py](verify_embed.py) compares every decoded segment against the independent GGUFs and can check the complete template. On our Mac, the line “The last train to London leaves at midnight.” produced [the same WAV](../docs/audio/roundtrip.wav) with seed 42 from the original voice, the PNG and the single-voice HTML. Numerical results may differ by device.

| Artifact from the example | SHA-256 |
| --- | --- |
| 98,006-byte [image](../docs/Captain.png) | `edc3d74602842e477224776bacdd95e0a3fe133c955bf5e1946d6b8e81b3bf9b` |
| 34 decoded rows | `479d147b9921d13aaee5a798e41dc22e07d36d3735b49d1173a519c1f0686953` |
| Browser-built backbone | `0bf35d6058212ddaf90dc9fcf5725ddbfdf16cc911152e4dc2da05548357dce5` |
| Browser-built audio model | `65a46688dbd890ccddb09c872323b585978a20bdbdc2d0ad333e7bd95b5dbdee` |
| WAV from all three paths on the test Mac | `ebe17885824b98baeb634388e1cd39a512df25fb1418003fa87a517feb450e9c` |

The original image can vary across browsers because fonts and compression differ. Compare the row digest for portability. The Python fitter uses different matrix operations. Its rows are identical, while its floating-point calibration can differ. [Listen to the Python build using stock llama-tts](../docs/audio/card-native.wav).

## Rebuild from source

Use Node 24, npm, a POSIX shell and Python 3.12. The [GitHub build](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50085682639) recovered the same bytes on Linux. The hosted runner exercises the compiler and round trip. It skips GPU synthesis.

From the repository root, with the [original Desktop ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip) in the current directory, run the following in a clean checkout. The ZIP’s SHA-256 is checked before extraction. The HTML base64-encodes the model weights in separate 3 MiB chunks which are consumed as the browser parses them.

```sh
(cd web && npm ci --ignore-scripts && npm run compile && npm test)
mkdir -p build/originals
python3 web/assemble.py --check --zip Caramel-2-Desktop.zip --output build/Caramel.html
(cd build && shasum -a 256 -c ../web/Caramel.html.sha256)
unzip -qj Caramel-2-Desktop.zip 'Caramel-2/models/*.gguf' -d build/originals
python3 web/verify_embed.py build/Caramel.html build/originals --template
node web/smoke.mjs build/Caramel.html build/voice
python3 web/verify_embed.py build/voice/Captain.html build/voice --personal --template
```

Use Chrome with hardware WebGPU for the full smoke test. Set `COMPILER_ONLY=1` for an offline CPU test without speech. To rebuild the WebAssembly modules themselves, use the [compiler instructions](../builder/README.md). [assemble.py](assemble.py) adds one entry point to the shared recording compiler for validated card rows and keeps the v0.2.0 Desktop package reproducible. Run `python3 web/assemble.py` after source changes to regenerate the [small ZIP reader](../docs/studio.html).

## Practical limits

- 1.28 GB for the original HTML, 1.01 GB for a typical personal HTML, several GB of free memory for the browser. Use a desktop computer. Mobile playback of the demo is separate from local synthesis.
- Up to 400 characters and 250 text tokens per take. Prefer short English sentences. Check names and numbers. A generation can drift or miss its stopping point.
- The offline page has no external scripts and sets `connect-src 'none'`. Links in About open only when clicked. No account, local HTTP server or model cache is required. Downloaded HTML is executable software. Check the [release checksum](Caramel.html.sha256) and use trusted files.
- [Model and implementation credits](CREDITS.txt) · [Project license](../LICENSE) · [Sampler license](LICENSE.mlx) · [Speaker provenance](../CREDITS.md).
