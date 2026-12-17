# A voice compiler in one HTML file

[**Build a voice**](https://infinityscroll.github.io/caramel-2-gguf/make.html) · [Watch the recording](https://infinityscroll.github.io/caramel-2-gguf/#demo) · [Listen to 60 exports](https://infinityscroll.github.io/caramel-2-gguf/#bench) · [Download the standalone HTML](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-Voice-Builder.html)

The input is one 2–12 second recording and an official [Caramel-2 Desktop ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip). The output is a new desktop app that speaks in the selected voice. The two model files in its `models/` folder work with stock llama.cpp b13414. The app also includes the editor, launchers, native speech tools and licenses.

## Use it

1. Keep the original ZIP. Open [make.html](https://infinityscroll.github.io/caramel-2-gguf/make.html) or the file at `editor/make.html` in the extracted desktop package. You can disconnect now.
2. Record a line, open an audio file or click **Try the Captain sample**. Use a single consenting speaker with little background sound. Trim the recording if needed. Use a lowercase voice name like `pilot`.
3. Select the **original** Desktop ZIP and choose **Build my ZIP**. Leave the tab open until the result is ready. The original v0.1.0 ZIP also works.
4. Save and extract the new ZIP in a different folder. If the original server is running, stop it with Ctrl+C. [Launch the new copy](../README.md#start-talking) and enter a new sentence.

The personal ZIP is about 836 MB including 756 MB of weights. It has one voice. The reference encoder and the original audio file are absent. Keep the unmodified Desktop ZIP to make another voice. For multiple voices or further rebaking, use [bake.py](../bake.py).

**Anyone who gets the personal ZIP can reproduce the speaker.** Only use recordings with permission. Get specific consent before sharing a model. Keep the credits and licenses with the files.

## Where the computation runs

The compiler uses a worker, two small WebAssembly modules, the browser's audio decoder and the model weights in the selected ZIP. Everything except that ZIP is in one HTML document. The page has no external scripts, fonts, media or telemetry. A content security policy sets `connect-src 'none'`. The explicit download and navigation links open GitHub. The page reads files in chunks from the current tab. There is no remote transcription, model service or account.

A browser handles recording, compilation and ZIP creation. The **exported app** does speech inference with the native CPU or Metal runtime. Opening the compiler alone does not run a native program. Use a recent 64-bit desktop browser with WebAssembly SIMD, Web Crypto, Web Audio, raw DEFLATE and several GB of free memory. Use a WAV if microphone permissions or codec support get in the way. There is no mobile runtime in this release.

## How it works

| Stage | Implementation |
| --- | --- |
| Read the source | [archive.js](archive.js) authenticates the compressed desktop package with a pinned SHA-256 before inflating anything. [gguf.js](gguf.js) reads tensor slices without copying the source model. |
| Encode speech | [inference.js](inference.js) runs the causal AudioVAE and a 12-layer patch encoder. It quantizes virtual tokens and dequantizes them before calibration, just as the eventual runtime will. |
| Calibrate | The 14-layer backbone runs 48 fixed prompts. The two common causal prefixes are computed once and shared by the prompt branches. Attention masks prevent each branch from reading any other branch. |
| Fit the voice | The [speaker correction](../docs/method.md#why-token-embeddings-alone-fall-short) protects the span of the speech generator's FSQ output and bias. Woodbury's identity reduces the regularized text solve to 545 dimensions. Cholesky and triangular solves use 64-bit arithmetic. |
| Make the model | The writer replaces the preset tokens, TTS template, embeddings and corrected fusion matrix. It drops the encoder and the backup matrix. All other model tensors pass through unchanged. |
| Make the app | The assembler updates the voice picker, help text and checksums. The native programs and library bytes stay unchanged. It copies only entries from the authenticated base package. |

[core.c](core.c) and [matrix.h](matrix.h) contain the numerical code. A packed panel feeds a two-row, 32-column SIMD matrix kernel. Where available, relaxed SIMD permits fused multiply-add. The two paths can round differently. Audio resampling, hardware and quantization can also change the exported pair ID and synthesized waveforms. The [evaluation](../bench/personal.md) uses real exports.

### Checksums and packaging

The v0.2.0 archive appends `editor/make.html` and `BUILDER-SHA256` to a static desktop ZIP. A builder cannot embed a digest of its own containing file. [desktop.json](desktop.json) pins the exact base length up to its central directory, the original index and the SHA-256 of the complete base ZIP. The worker reconstructs this base with that index and checks the digest. The appended files and the outer central directory are never read as input or copied to a personal export. For v0.1.0 the worker hashes the original entire ZIP.

To authenticate **the whole v0.2.0 download**, including the builder, use the [published external digest](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip.sha256). Inside the folder `SHA256SUMS` covers the base app and `BUILDER-SHA256` covers the HTML. The builder accepts only the pinned packages. Do not repack your input ZIP.

## Rebuild or test

From the repository root using Python 3.12+, Zig 0.14.1 and Node 24. No npm dependencies are required.

```sh
sh builder/build.sh
python builder/package.py --check
node --test builder/test.mjs
```

`--check` verifies the complete checked-in HTML against the source and both freshly built Wasm binaries. Omit the flag to regenerate the HTML. The following runs the same WebAssembly compiler and archive writer on the included [synthetic Captain sample](../voices/captain.wav). It uses the downloaded Desktop ZIP and writes a new archive. Keep the input and output separate.

```sh
node builder/verify.mjs Caramel-2-Desktop.zip personal.zip
unzip -q personal.zip -d personal
python tools/check_portable.py personal/Caramel-2 --personal --output build/captain-audio
```

To create a new distribution from the [pinned upstream releases](../runtimes.json), use fresh paths. The second command trusts your locally constructed base. It updates `builder/desktop.json` and `docs/make.html`. Publish those together with your archive if you distribute a fork, updating the download links as needed. Archive compression can vary across build environments.

```sh
python tools/portable.py build/full --builder-base --zip build/base.zip
python builder/package.py --base build/base.zip --pin --zip build/Caramel-2-Desktop.zip
```

Model by [Cloudy](https://cloudy.so). See the [original project](https://github.com/naklecha/caramel-2), [NOTICE](../NOTICE), [license](../LICENSE) and [third-party credits](../CREDITS.md).
