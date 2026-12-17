# Natural voices

Type an English line and choose one of ten [KittenTTS 2 Nano](https://huggingface.co/KittenML/kitten-tts-2-nano) speakers. The browser runs the English INT4 network and neural waveform decoder locally with one CPU thread. The voices are presets. The worker accepts neither microphone recordings nor personal embeddings.

The browser receives about **16.9 MB** of compressed model, runtime, dictionary and style data for all ten speakers. A single speaker needs about **13 MB**. The worker bundle adds about 87 KB. Base64 in a portable file adds roughly one third to binary sizes. Expanded weights, runtime memory and the pronunciation dictionary take more RAM than the download.

## Build and test

Run from the `web` directory with Node 22.18 or newer, after installing the existing web dependencies.

```sh
node natural/pack.mjs ../docs/natural
npm run site
node natural/check.mjs ../docs chromium firefox webkit
```

The packer uses Node built-ins. It downloads the pinned source files below, verifies their SHA-256 digests, splits the verified style tables into raw little-endian float32 arrays, and writes 13 gzip files with a `.bin` suffix plus `NOTICES.txt`. A static host should serve these as regular binary files. The worker handles gzip itself. HTTP `Content-Encoding: gzip` on the already compressed payload would cause double decompression.

For an offline build, pass a directory containing the four original files as the second argument to `pack.mjs`. Use the base filenames from this list.

- [kitten_tts_2_nano_en_int4.onnx](https://huggingface.co/KittenML/kitten-tts-2-nano/blob/0843ae614780b04e4260c91b601e374c4b81250d/kitten_tts_2_nano_en_int4.onnx)
- [voices_en.npz](https://huggingface.co/KittenML/kitten-tts-2-nano/blob/0843ae614780b04e4260c91b601e374c4b81250d/voices_en.npz)
- [cmu_misaki_us.json](https://huggingface.co/KittenML/kitten-tts-2-nano/blob/0843ae614780b04e4260c91b601e374c4b81250d/g2p/cmu_misaki_us.json)
- [ort-wasm-simd-threaded.wasm](https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm)

The trusted worker bundles [ONNX Runtime Web's WebAssembly JavaScript loader](https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs). Build it as a classic dedicated worker with esbuild, bundling `natural/worker.ts` and defining `import.meta.url` as `self.location.href`. The runtime gets its WebAssembly bytes directly from the verified pack.

The smoke test uses the site's actual index and content security policy. It disables service workers to isolate the loader, reads the network pack, disconnects, checks samples and word timing, replaces a cached file with the wrong valid gzip file and checks that only that table is refetched. It also opens a local offline test page that creates a Blob worker from the trusted bundle. An incomplete pack or a mismatched style table must fail before the real one-voice input can synthesize. Playwright browser binaries need to be available. Pass `chrome` to test the installed Google Chrome.

## Integration

Start `new Worker('natural.js')` on the same origin as the site. Send one command at a time.

- `{kind:'load'}` loads every voice from `./natural/`. The optional `base` changes the same-origin directory. The optional `voice` selects a single lowercase voice ID. The worker posts `progress` events and a `ready` message with `voices`, `total` and `cached`. Cache storage is optional.
- `{kind:'speak',voice:'iris',text:'Give this picture a voice.'}` emits `audio` with mono float32 `pcm`, `sampleRate` of 24,000, `ms` of generation time and `words` with start and end times in seconds. Optional `rate` ranges from 0.65 to 1.5.
- `{kind:'style',voice:'iris',table}` adds a speaker to a running worker. Pass the compressed Iris table as an ArrayBuffer. After the worker verifies the digest, it replies with `ready` and the loaded speaker IDs. This keeps the existing dictionary, WASM module and inference session alive.
- `{kind:'cancel'}` aborts pending downloads. Terminate the worker to interrupt a running CPU inference immediately. Start a new worker for the next request. Worker failures emit `error` with a `message`.

Preset IDs are `eleanor`, `martha`, `serena`, `iris`, `grace`, `edith`, `otis`, `vincent`, `max` and `danny`. See [the upstream voice descriptions](KITTEN.md).

For a portable export, `exportAssets('max',signal)` in `assets.ts` returns a map of compressed ArrayBuffers named `english.bin`, `runtime.bin`, `dictionary.bin` and `max.bin`. Pass `undefined` as the first argument to include all ten voices. A trusted player can send `{kind:'load',assets}` and transfer `Object.values(assets)`. The worker checks the embedded files without touching the network or cache. Its fixed manifest validates expanded byte counts and SHA-256 on both paths. Supply the trusted player code separately. A voice payload must never choose the code or its digest.

## Limits and measurements

English pronunciation uses the model's 124,915-entry CMU-to-Misaki dictionary. The local frontend expands numbers, punctuation and common abbreviations. Unknown terms are spelled out. Names, ambiguous words and non-English text can be mispronounced. Long passages are divided into phrases. Applications should use short lines for quick playback.

On an Apple M5 Mac, the single-threaded worker generated “This picture can say any words you give it” as a 3.375-second Iris clip in 1.14 seconds on Chrome 159, 1.11 seconds on Firefox 162 and 1.04 seconds on WebKit 27.2 after loading. These measurements exclude download and initialization. A narrow viewport on desktop does not measure phone performance. The stochastic decoder can vary slightly between runs. The tests check the waveform and timestamps without assuming identical sample hashes.

### Switching speakers

The main player now keeps the ONNX session, engine and dictionary alive across speaker changes. It loads and verifies one additional style table. The initial cold start still has to create the session.

On an Apple M5 in Chrome 159.0.8154.59 over a loopback server, the median across twelve switches went from **2,509.5 ms to 628.5 ms**. The test times a click on Speak through WAV availability for “Give me a new line.” Both passes begin in a fresh browser. Each pass visits all ten voices and ends with cached switches offline. The cold start and final unchanged-speaker control are excluded from the median. This measures the interface and initialization cost on one computer. It says little about long-form generation or a cold mobile connection.

| Take | Initial | Iris | Otis | Eleanor | Martha | Serena | Grace | Edith | Vincent | Max | Danny | Iris offline | Max offline | Repeat Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [First implementation](https://github.com/infinityscroll/caramel-2-gguf/commit/0308c9ec148761eeb17d15888f38a9b1a7d797b5) in ms | 2771 | 2461 | 2541 | 2508 | 2478 | 2510 | 2526 | 2495 | 2509 | 2593 | 2560 | 2442 | 2644 | 747 |
| Reused session in ms | 2743 | 610 | 666 | 629 | 628 | 628 | 660 | 628 | 626 | 743 | 677 | 611 | 760 | 748 |

Run `node web/natural/switch.mjs http://127.0.0.1:8000/` from the repository root against a local server for `docs`. Set `BROWSER=firefox` or `BROWSER=webkit` for other engines. Set `TAKES` to a directory to keep audio, PNG and SVG samples. To compare against the older build, point the same test at a server for its `docs` with `BASELINE=1` to allow worker restarts. All fourteen pairs had equal sample counts and zero-offset PCM cosine similarities above 0.9988 in this run.

## Redistribution

Keep [NOTICE](NOTICE), the upstream [model card](KITTEN.md) and the accompanying licenses with releases. The generated `NOTICES.txt` includes all of them. KittenML explicitly licenses the [model, voice packs and bundled G2P files](KITTEN.md#license) under Apache 2.0. The distribution also includes [CMUdict's notice](LICENSE.cmudict), [ONNX Runtime's MIT license](LICENSE.ort) and [third-party notices](ThirdPartyNotices.txt).
