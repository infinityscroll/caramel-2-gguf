# Two small voices for JavaScript

Captain and Ada are independent single-speaker English text-to-speech models. Each 745,776-byte file contains the learned weights for one voice. The same JavaScript decoder reads either file, including when those bytes travel inside a picture. The decoder needs no WebGPU, server, speech API or package install. A picture viewer can display the artwork. A compatible player supplies the code that runs the model.

These previews were distilled from two synthetic [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) blends. They synthesize new lines locally. They can sound buzzy, lose consonants, or pronounce a word incorrectly. They do not run Caramel-2 or clone a new voice from a recording. The sample name identifies the training voice, and the student approximates that voice.

## Use a voice

Load `decoder.js` as a classic script. Supply the raw model bytes as a `Uint8Array`. The same call replaces the current voice on a subsequent load. The global binding is named `Captain` for both voices.

```js
Captain.load(bytes)
const clip = Captain.speak("The train leaves in ten minutes.", { rate: 1.05, pitch: -1 })
const { pcm, sampleRate, words } = clip
```

The return value includes an Int16Array of 24 kHz mono PCM and estimated word times in seconds. Play it from a user gesture in a browser.

```js
const context = new AudioContext()
await context.resume()
const audio = context.createBuffer(1, pcm.length, sampleRate)
audio.copyToChannel(Float32Array.from(pcm, s => s / 32768), 0)
const source = context.createBufferSource()
source.buffer = audio
source.connect(context.destination)
source.start()
```

The rate range is 0.65 to 1.5, with a default of 1. Pitch accepts -5 to +5 semitones and defaults to 0. Use short English sentences. Each call accepts up to 240 UTF-16 code units, roughly 320 pronunciation tokens and 1,800 acoustic frames. Include punctuation for pauses. Longer input can be split at sentence boundaries. Uncommon names, acronyms, homographs and dates may need to be spelled out.

## Build and test

Run the runtime checks with Node 24 from this directory. They compare raw and embedded versions, verify that changing the weights changes the output, and check timing, pitch, speed and malformed inputs.

```sh
node ../player/extract.mjs ../../build/lite
node test.cjs
```

Building an embedded classic script from an existing model takes Python 3.12 and NumPy. An embedded build can call `Captain.speak(text)` directly. Keep the three notice and license files with redistributions, including embedded versions.

```sh
python -m pip install numpy==2.2.6
python build.py --weights ../../build/lite/captain.bin --out build/captain.js
python build.py --weights ../../build/lite/ada.bin --out build/ada.js
cmp decoder.js build/decoder.js
```

The builder also writes the shared decoder and a copy of the packed voice beside each output. The binary format follows [model/layout.json](model/layout.json). Each record specifies a tensor name, byte offset, row count and row width. A zero width marks a float32 vector. Matrix records contain one little-endian float32 scale per output row followed by signed int8 values in row-major order. The decoder has a fixed architecture. It reads weights as numbers and never evaluates model bytes as code.

## Model

Six residual convolution blocks encode phonemes and stress. A duration head maps those tokens to 12.5 ms frames. Three temporal blocks predict pitch, voicing, three noise bands and 96 spectrum values per frame. The training export folds the stress lookup and inverse cosine transform into the model. A pulse-synchronous JavaScript synthesizer mixes the voiced and noise sources through a minimum-phase spectral filter.

The [training recipe](training/README.md) documents the synthetic speakers, prompts and fitting steps. The original [tiny-voca configuration and Dizione dictionary](https://huggingface.co/n4ze3m/tiny-voca/tree/5fe06641d0afecb3c04bc9faca2cf64d9b2b1600) supply vocabulary IDs and words only. The builder front-codes the dictionary after adding several pronunciations. See [NOTICE](NOTICE), [LICENSE](LICENSE) and [LICENSE.cmudict](LICENSE.cmudict).
