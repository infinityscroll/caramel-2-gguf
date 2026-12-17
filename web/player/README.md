# Voice.png in the browser

[Open the player](https://infinityscroll.github.io/caramel-2-gguf/) · [Watch with sound](https://infinityscroll.github.io/caramel-2-gguf/Voice-png.mp4) · [Open the 1.5 MB self-contained SVG](https://infinityscroll.github.io/caramel-2-gguf/Voice.svg)

Drop a saved picture, paste one from the clipboard or choose a file. Type a short line in English. Click the portrait or **Speak** to play, or use Ctrl/Command + Enter. Escape stops it. Open the QR at full size with a click. The phone link opens an editable copy that waits for a gesture before making sound.

## File types

* **Voice.png** is a standard lossless PNG. Each sample carries a small trained neural speech model, plus the Q4_0 prompt for a second engine. The browser reads data and executes only its own decoder. Images contain no recorded speech. A JPEG, PNG or WebP photo can replace the art. Only the visible crop is exported in the picture.
* **[Otis.png](https://infinityscroll.github.io/caramel-2-gguf/cards/Otis.png)** adds a natural English voice to a Captain card. It also carries the full KittenTTS English network and dictionary. Drop it into the player to use that voice. Choose Instant or Caramel-2 to hear the underlying Captain instead.
* **[MP4 or WebM](MOVIE.md)** carries the spoken take and visible code. Where supported, choose **Video** after generating speech. Drop a public clip back onto the page to read the QR, recover a custom cover and edit the line. A private Caramel-2 clip omits the reusable prompt and QR.
* **[Pocket.png](../../docs/cards/Pocket.png)** is a raster with a printable code. All voice data is in the QR. A screenshot or a JPEG works if the QR stays sharp. Tap it to enlarge, print or save a QR-only PNG. A [Pocket SVG](../picture/POCKET.md) includes a standalone decoder and a complete model for one robot voice.
* **[Caramel voice PNG](../README.md)** is the older 1056 × 580 card. Its orange bars store a Q4_0 speaker prompt in pixels. The web player recognizes the original synthetic Captain by a SHA-256 digest of his speaker rows and offers the small model too. A display name alone cannot select a public voice. When creating a personal card, use a clear 2–12 second recording, with permission. The voice print is reusable, so keep the original PNG private.
* **[Voice.svg](../picture/README.md)** is a standalone, scripted SVG document. The neural model, dictionary, synthesizer, font and interactive player travel together. It plays in its own tab, works with no network, and stays a still picture in a passive viewer. The web app downloads a trusted template from the same site, updates text nodes and optionally embeds a cropped raster label. Dropped SVGs are refused. Only open active documents you trust.

## The data in a postcard

Each public sample is a 1200 × 1200 raster. The 1200 × 732 cover sits above the typeset message and a QR. Instant and Natural cards include a private ancillary `caRM` chunk. Its uppercase last letter tells PNG editors to discard unknown content after pixel edits. All multibyte header fields and PNG chunk fields are big endian. See the [browser reader and writer](codec.ts) and the [independent Python reader](../../bake.py).

| Offset in chunk | Size in bytes | Meaning |
| --- | ---: | --- |
| 0 | 1 | Format version 1 |
| 1 | 1 | 0 for Captain, 1 for Ada |
| 2 | 1 | 1 if the cover is a photo, otherwise 0 |
| 3 | 1 | Number of Q4_0 speaker rows, including two delimiters |
| 4 | 2 | Message byte length N |
| 6 | 2 | Reserved, zero |
| 8 | N | UTF-8 English message, normalized whitespace |
| 8 + N | rows × 1,152 | Original Caramel speaker prompt |
| Remainder | 745,776 | Quantized neural parameters for the small CPU voice |

The two [published hashes](voices.json) per public profile pin the Q4_0 bytes and the entire student. The reader checks dimensions, lengths, flags, CRC and digests before passing these bytes to the model. A valid hash identifies those voice bytes only. Anyone can change the text or visible cover.

The Captain and Ada QR codes and links contain the public voice ID and readable text after the hash mark. The app never sends that fragment to a speech service. Anyone you send it to can read it. QR recovery accepts only this app’s exact URL scheme and never follows an arbitrary scanned link. Image compression can destroy the embedded model. If the QR survives, the player recovers the words and looks up the matching public PNG. A QR never contains a private recording.

### The Natural extension

An optional `kiTT` chunk starts with version 1 and a zero-based speaker index, one byte each, followed by two reserved zero bytes. Three unsigned 32-bit lengths precede three consecutive gzip streams in the same order. They contain the English INT4 ONNX graph, the dictionary and that speaker’s style table. See the [voice order and validation](../natural/assets.ts) and [file manifest](../natural/manifest.json). The reader checks the PNG checksum, exact expanded lengths and SHA-256 hashes before use. An `iTXt` chunk carries notices.

The trusted player supplies the JavaScript worker and the 3,836,894-byte compressed WebAssembly runtime. No dropped file selects executable code or defines a trusted hash. The separate [Otis.svg](https://infinityscroll.github.io/caramel-2-gguf/cards/Otis.svg) includes the runtime for offline use. A QR like `#captain=Hello&voice=otis` restores the preset by name. The Python reader uses only the original Caramel-2 rows in `caRM`.

### A printable profile

[Pocket](../pocket/README.md) accepts a local 2–12 second voice recording or [estimates the same acoustic features](../profile/README.md) from an original Caramel PNG. This path runs on a CPU. The synthesized voice sounds robotic. Voice identity can be lost even if pitch is close.

The printable packet is the 88 quantized bytes followed by their big-endian CRC-32. Base64url without padding encodes these 92 bytes in 123 characters. The fragment `#v1=<packet>&say=<words>` carries the version and editable message. For a scanned code the player validates the URL prefix, length, keys, canonical base64url, CRC and text before decoding. The checksum detects accidental damage. It does not prove origin or permission. The robot’s serial number is the checksum displayed in hexadecimal.

The only shared weights come from the trusted application. A worker compiles the profile into a 745,776-byte voice. Instant and Pocket then use the same CPU decoder. Both expose phoneme-derived word times. The caption highlights those words during playback. Save SVG installs the compiled voice in the local player. Treat the code, link, postcard and SVG as reusable personal data.

If a messaging app adds bars or captions around a card, the reader retries small squares near the expected QR position at different heights and scales. It recovers the words and voice without copying the surrounding interface into the new picture. Codes can still fail after blur, cropping or strong compression. Use the original file or tap the code to enlarge it.

## Speech paths

**Instant** runs on CPU. Each of the two small [students](../lite/README.md) was trained on a different authorized synthetic Kokoro voice. The app fetches one card and the shared [decoder](../lite/decoder.js) on demand. Sliding a saved original postcard into the app supplies the network weights directly. The decoder generates 24 kHz mono PCM using the dictionary, acoustic prediction and a pulse/noise synthesizer. Nothing calls an operating-system TTS voice. It can sound electronic or misread names and numbers.

**[Natural](../natural/README.md)** uses KittenTTS 2 Nano on one CPU thread. A cold visit needs about 13 MB for the first preset. A new voice adds one small table. Save a WAV to keep an exact reading. The neural decoder draws random noise, so samples can vary slightly between generations.

**Caramel-2** reuses the [studio’s WebGPU kernels](../gpu/) and the original GGUF speaker prompt. The worker writes the acoustic rows directly into prefill and supplies the count between delimiters. This is the live-reference conditioning path. The [residual correction for llama.cpp](../../bench/control.md) solves a different problem, where references reach the generator as ordinary token IDs. Playback uses the original unfitted fusion and five flow steps. Text uses a fixed English-oriented subset of the tokenizer, with byte fallback. All users download the same parts regardless of the words they type.

| Pack | Bytes | Purpose |
| --- | ---: | --- |
| Shared | 113,391,199 | Local audio features and projection |
| Render | 535,294,863 | Text backbone, flow model and vocoder |
| Record | 161,779,993 | Waveform encoder and the two delimiter rows |

A cold start for playback is 648,686,062 bytes. A recording-only session takes 275,171,192 bytes. Doing both once with storage available takes 810,466,055 bytes. The 37 files contain a byte shuffle of the original model blocks followed by lossless gzip. The [loader](../live/download.ts) verifies compressed SHA-256, checks decompressed lengths, restores the GGML order and retries stalled parts. The application does not request them on page load. Your browser can evict storage, especially in private browsing.

The service worker caches the small app shell and requested public assets. Natural and Caramel use their own model caches. Use the cache control under **What gets shared?** to remove both model packs. Browser site settings can remove everything. No private audio, prompts or images are written to those caches.

## Build

Run these commands at the repository root with Node 24, Python 3.12 and Chrome. The `docs` folder in a clean checkout already runs the small voices. For local development use HTTP on the loopback interface or HTTPS. Do not open `index.html` as a local file. For a one-file player open [Voice.svg](../../docs/Voice.svg) directly in your browser instead.

```sh
npm ci --prefix web --ignore-scripts
node web/player/extract.mjs                 # .bin and .q4 in build/lite/
node web/lite/test.cjs
node --test web/profile/test.mjs
node web/pocket/test.cjs
python3 web/picture/make.py --voice all --check
npm run site --prefix web
npm test --prefix web
python3 -m http.server 8000 --directory docs --bind 127.0.0.1
```

To enable recording and full Caramel-2, put the two [pinned Q4_0 files](../../weights.json) in `caramel-models`. The converter checks both complete digests before building any browser files. Regenerate the scripts after packing so the workers use the new hashes.

```sh
node web/live/pack.mjs caramel-models docs/model
npm run site --prefix web
node web/live/check.mjs docs/model caramel-models
```

The [GitHub Pages workflow](../../.github/workflows/pages.yml) pulls the same files from a pinned desktop ZIP and produces a static site. It keeps the large model files out of git. Serve the .bin files as ordinary binary files. Their gzip streams are a model format, so avoid setting HTTP Content-Encoding to gzip on those raw files.

Run the UI smoke test against your local server in another terminal. It exercises speaker switching, text changes, compressed JPEG recovery, downloads, photo covers, a standalone SVG, malformed inputs and offline reloads when service workers are available.

```sh
BROWSERS=chrome node web/player/smoke.mjs http://127.0.0.1:8000/
# With Playwright’s other browser engines installed
BROWSERS=chrome,firefox,webkit node web/player/smoke.mjs http://127.0.0.1:8000/
BROWSERS=chrome,firefox,webkit node web/player/natural-smoke.mjs http://127.0.0.1:8000/
BROWSERS=chrome,firefox,webkit node web/player/remix.mjs http://127.0.0.1:8000/
BROWSERS=chrome,firefox,webkit node web/player/upgrade.mjs http://127.0.0.1:8000/
```

To redraw both public posters from the extracted inputs, run `node web/player/make-cards.mjs build/lite`. Rasterization can vary between Chrome releases. Only run [seal.mjs](seal.mjs) when intentionally updating the trusted public voices. Keep the matching published digests in `bake.py` synchronized.

## What we measured

Short English prompts on one Apple M5. [Captain](../lite/eval/captain.json) generated 58.91 seconds in 1.22 seconds of incremental synthesis, and [Ada](../lite/eval/ada.json) generated 64.39 seconds in 1.47 seconds. Those Node results exclude the initial download, script startup and playback. They do not predict a phone’s speed.

On the same 20 prompts, Whisper base.en scored 15 edits in 182 words for Captain and 16 in 182 for Ada. WeSpeaker ranked the intended voice first among five synthetic references on 20/20 and 17/20 respectively. The scripts and voices were selected during development. These checks do not measure general voice cloning accuracy or listener preference. The full Caramel results are [measured separately](../../bench/html.md).

To rerun the small model test, extract the cards, prepare the [scoring environment](../../bench/README.md#reproduce) and supply the two local scorer paths.

```sh
python web/lite/eval/replay.py --repo . --decoder web/lite/decoder.js \
  --whisper models/asr --wespeaker models/we.onnx --out build/scored \
  build/lite/captain.bin build/lite/ada.bin
```
