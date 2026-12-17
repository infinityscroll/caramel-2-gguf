# Local card movies

[movie.ts](movie.ts) renders an opaque square canvas at 30 frames per second and combines it with the supplied mono PCM. Encoding runs in memory in the browser. The encoder makes no network requests, opens no microphone or camera and never plays the audio.

The video contains the rendered frames and encoded audio. The visible QR on public cards carries editable words and a preset name or a reusable 88-byte Pocket profile. Share only with permission. Video exports of private Caramel-2 cards omit the code and speaker data. A listener can still record the sound.

Drop an exported clip up to 64 MiB into the player. The reader samples frames without playing them and searches for this site's QR format. The QR can survive resizing or transcoding if the modules stay legible. A compatible screenshot works too. The reader never navigates to a URL found in a file.

## Integrate

```ts
import { movieSupport, renderMovie } from './movie';
import { download } from './files';

const support = await movieSupport();
if (support.available) {
    const controller = new AbortController();
    const output = await renderMovie(
        { pcm, rate, side: 1080, paint },
        (text, portion) => report(text, portion),
        controller.signal,
    );
    download(output, output.type === 'video/mp4' ? 'Voice.mp4' : 'Voice.webm');
}
```

Use `support.format` to preview the preferred format and `output.type` to name the actual download. Call `controller.abort()` to cancel. Cancellation rejects with an `AbortError`.

- `pcm` is a mono `Float32Array` with normalized samples. `rate` is the source sample rate in Hz. The default card pipeline supplies 24 kHz speech.
- `paint(context, seconds)` draws the entire square synchronously. Each frame receives its own canvas save/restore pair. Derive the picture from `seconds`, starting at zero. Encoding can run faster or slower than playback, and a fallback can restart at zero.
- Prepare fonts and images before exporting. The canvas must remain origin-clean. The painter should use only existing local assets.
- A secure context with WebCodecs, OfflineAudioContext and a supported pair of encoders is required. If `support.available` is false, keep the WAV and image downloads available.

## Formats and timing

The helper tries H.264 Baseline + AAC-LC in a seekable MP4, then VP8 + Opus in a seekable WebM. [movie-box.ts](movie-box.ts) writes those two specific containers. The timeline uses 48 kHz ticks and one frame per 1,600 samples. An offline audio context resamples other rates. A silent block primes the audio encoder to protect the first syllable. The MP4 edit list compensates for AAC encoder delay based on the observed extra packets. The WebM carries Opus pre-skip, codec delay and end padding. Audio encoder behavior varies by platform. Always check decoding and timing on each target browser.

These files are original project code. The encoders come from the browser. There is no bundled codec, third-party muxer or new runtime license notice. FFmpeg, Playwright and esbuild are test tools. Format references include the [WebCodecs AVC registration](https://www.w3.org/TR/webcodecs-avc-codec-registration/), [AAC registration](https://www.w3.org/TR/webcodecs-aac-codec-registration/) and [Matroska Opus mapping](https://www.matroska.org/technical/codec_specs.html#a_opus).

## Test

Install the project’s development dependencies in `web/`. The test uses local browser executables and FFmpeg on PATH. Set `FFMPEG` to a specific executable if needed.

```sh
MOVIE_DIR=build/movie-tests BROWSERS=chrome,firefox,webkit node web/player/movie-test.cjs
```

Use `chromium` in place of `chrome` to test Playwright’s Chromium. Omit `MOVIE_DIR` to clean up the generated files automatically. The test draws a procedural card and writes a synthetic chirp WAV. It verifies the frame counter strip after decoding, checks the audio sample count and correlation against the source at zero lag, and tests browser seeking. It also exercises a one-frame clip, 44.1 kHz input, a forced AAC failure, cancellation and missing encoder support.
