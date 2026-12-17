# Pocket

A recording or an existing Caramel voice PNG can become a tiny English text-to-speech profile. The 88-byte profile can travel in a QR code. A web player supplies a shared 1,509,748-byte model, a pronunciation dictionary and a CPU decoder. The same profile can also be compiled into a 745,776-byte model that travels with an offline player.

**Expect a robot voice inspired by the reference.** Pocket often keeps the pitch range and some of the speaker's tone. It can confuse speakers, flatten expression, lose consonants or mispronounce words. The neural network learned from synthetic English speech. Performance on personal recordings and physical phones is unmeasured. Use voices with permission. Anyone with a profile or compiled model can generate new lines with it.

## Browser

Load [transfer.js](transfer.js) and [the shared decoder](../lite/decoder.js) as classic scripts in a worker. The application supplies a trusted copy of [transfer.bin](../../docs/transfer.bin) as a Uint8Array. Either input method in [the profile module](../profile/README.md) yields a Float32Array with 88 measurements.

```js
const packet = VoiceTransfer.encode(profile)
const recovered = VoiceTransfer.decode(packet)
const voice = VoiceTransfer.compile(model, recovered)
Captain.load(voice)
const { pcm, sampleRate, words } = Captain.speak('Can you hear a picture?')
```

The returned PCM is a mono Int16Array at 24 kHz. The global name `Captain` is the shared decoder API for every speaker. Use `VoiceTransfer.compile(model, profile)` to skip quantization when sharing is unnecessary. Once the decoder has loaded a compiled voice, synthesis needs no access to the profile, recording, transfer model or network. See [playback and text limits](../lite/README.md).

## Version 1 packet

The container or URL carries the version. The payload is exactly 88 unsigned bytes in [profile order](../profile/README.md). Code zero through 255 in the first byte uniformly spans the logarithm of 65–390 Hz. Every other byte stores a clipped, companded residual. For each channel, normalize by subtracting its fixed mean and dividing by its fixed standard deviation. Then compute the following.

```js
const code = Math.max(0, Math.min(255, Math.round(127.5 * (1 + Math.asinh(z) / Math.asinh(12)))))
const recoveredZ = Math.sinh((code / 127.5 - 1) * Math.asinh(12))
```

The [codec constants](model/quantizer-v1.json) were fixed using four synthetic lines from each of 44 presets and 24 from each of two blended anchors. They are independent of the model's normalization parameters. Retain them when retraining to keep existing packets readable. The packet is lossy and carries no encryption or authentication. Share only when intended. The surrounding application should validate its format and checksum.

## Model and test

The model starts with four ASCII bytes `VTP1`, followed by a neutral [packed voice](../lite/model/layout.json). The remaining little-endian float32 arrays contain 88 means, 88 scales, a 96 × 88 spectral adjustment matrix, then row-major weights and biases for two fully connected layers of dimensions 88 → 96 → 1,792. A SiLU activation separates the layers. The compiler folds the resulting gains and shifts into eight layer normalizations of the acoustic network and adjusts log pitch, pitch spread and the spectral baseline. Inference then uses the unmodified small voice decoder. The browser reads all voice bytes as numeric data.

From this directory, run `node test.cjs` with Node 24. The test covers every byte value in every codec channel, malformed inputs, repeatable compilation and two distinct synthetic readings. The [training recipe](model/README.md) explains the data and reproducible build steps. Keep [NOTICE](NOTICE), [LICENSE](../lite/LICENSE) and [LICENSE.cmudict](../lite/LICENSE.cmudict) with redistributions of a compiled model and player.

The [readback test](eval/README.md) covers 40 generated lines from ten synthetic speakers omitted from training. It includes the compact packets, local replay script and per-line results.
