# Pocket.svg

Pocket is a private, editable talking picture. The file contains the compiled voice, current text and optional cover art. Anyone who receives it can synthesize new speech. Share only with the speaker’s permission. For a fixed message, send the WAV instead.

## Build the empty template

```sh
python3 web/picture/make.py --voice Pocket
python3 web/picture/make.py --voice Pocket --check
```

The build writes `docs/Pocket.txt`, a trusted static SVG template with the shared JavaScript decoder and an empty `pocket-model` metadata node. It contains no personalized weights. The existing `--voice all` command builds this template alongside the three public pictures.

## Create a download

Read `Pocket.txt` as text from the same deployment. Only use the project’s own template. In the website bundle, import `pocketPlayer` from [pocket.js](pocket.js).

```js
const player = pocketPlayer(template, compiledWeights);
const filled = prefillSVG(player, message, { rate: 1, pitch: 0 });
const svg = cover ? albumCover(filled, cover) : filled;
download(new Blob([svg], {type: "image/svg+xml;charset=utf-8"}), "Pocket.svg");
```

Pass the final 745,776-byte `Uint8Array` returned by the local compiler. The 88-byte speaker profile and original recording stay outside the SVG. The helper base64-encodes the weights and writes the string through `textContent` on the empty metadata node. Keep the generated XML out of the page and public caches. The standalone player decodes the weights on first use and reuses the same model for subsequent lines and saved copies.

## Verify

After installing the development dependencies in `web/`, use a synthetic model fixture. The optional file argument defaults to `build/lite/captain.bin` from `node web/player/extract.mjs`.

```sh
BROWSERS=chromium,firefox,webkit node web/picture/test-pocket.cjs
```

The browser test serves the host helper with a self-only script policy, downloads the standalone picture, disconnects the browser and compares the exported PCM with the direct decoder. It checks re-saving and speaking fresh text with and without cover art, plus invalid input handling and preservation of the trusted script.
