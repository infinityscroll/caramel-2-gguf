# Caramel Live

**Start speaking while your LLM is still writing.** Send text fragments down a WebSocket and read raw audio back on that same connection. Interrupt, discard the queue and start another reply.

[Try the browser demo](https://infinityscroll.github.io/caramel-2-gguf/live/#story) · [Download the offline server ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.5.0/Caramel-Live.zip) · [Watch Qwen → Caramel-2](https://infinityscroll.github.io/caramel-2-gguf/live/Qwen-Caramel.mp4)

The public page runs inference in the tab. Try **Type live** and type a sentence, including a space after the full stop. Keep typing while it plays. **Text stream** replays editable text at a selected speed. Drop a voice PNG or choose a voice in the menu. Caramel-2 uses WebGPU and downloads up to 649 MB on first use. Otis works on CPU with about 13 MB.

The local server adds an actual WebSocket and an optional **Ask LLM** tab. The public page never connects to your computer's services.

**Try it offline in the browser.** Play one story with Otis while online. Let it finish, disconnect, then reopen [the same address](https://infinityscroll.github.io/caramel-2-gguf/live/#story) in the same browser profile. Change the opening. The player caches its public files and verifies the story model and voice before reuse. The site does not store your prompt or imported PNG in these caches. Drop a personal card again to use it. Private browsing and storage limits can prevent offline reuse.

**Want a real language model included?** [Story mode](https://infinityscroll.github.io/caramel-2-gguf/live/#story) runs a [24.4 MB story generator](../web/story/) alongside speech. With the [offline Story ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.5.0/Caramel-Live-Story.zip), your browser runs the language model and streams its output through the local speech WebSocket. Give it a story opening. It continues the scene one sentence at a time, waiting for room in the playback queue. This is a small English story writer. Choose **Ask LLM** to connect a general chat model.

## Start the server

Use Node.js 22.18 or later. The [ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.5.0/Caramel-Live.zip) includes the small speech models and dependencies. Extract it and open `Caramel Live.cmd` on Windows or `Caramel Live.command` on macOS. On Linux use `sh "Caramel Live.command"`. You can also run `node realtime/server.mjs --open` in the extracted folder.

From a source checkout, run these commands in the repository root.

```sh
npm ci --prefix realtime --ignore-scripts
node realtime/server.mjs --open
```

Open [127.0.0.1:8765](http://127.0.0.1:8765/) and press **Start stream**. Interrupt stops both queued playback and synthesis for that turn. The defaults need no external API, microphone or GPU. Press Ctrl+C in the terminal to shut down.

| Speech engine | Server option | Output | Voice names |
| --- | --- | --- | --- |
| KittenTTS 2 Nano on CPU | default | 24 kHz | `otis`, `eleanor`, `martha`, `serena`, `iris`, `grace`, `edith`, `vincent`, `max`, `danny` |
| Tiny electronic voice from a PNG | `--instant` | 24 kHz | `captain`, `ada` |
| Caramel-2 in llama.cpp | `--caramel-port 8172` | 48 kHz | `ada`, `emil`, `sage` |

For full Caramel-2, start [Caramel-2 Desktop](https://github.com/infinityscroll/caramel-2-gguf/releases/tag/v0.2.0) first, then run `node realtime/server.mjs --caramel-port 8172 --open`. Alternatively, `python caramel.py --serve --port 8172` uses the same speech endpoint from a checkout. The adapter defaults to five flow steps. Add `--steps 10` to trade speed for more denoising steps.

## Connect a real chat model

If your local chat server has an OpenAI-compatible `/v1/chat/completions` endpoint on port 8080, use the following command. Supply its model name with `--model` if needed. You can combine this with `--caramel-port 8172`.

```sh
node realtime/server.mjs --llm-port 8080 --open
```

Choose **Ask LLM**. The browser reads chat completions directly from the configured loopback port and sends each text delta to the speech socket. Permit the specific origin `http://127.0.0.1:8765` on the chat server. For [llama-server](https://github.com/ggml-org/llama.cpp/blob/b13414/tools/server/README.md), add `--cors-origins http://127.0.0.1:8765` when starting the chat model. The CLI below works without browser CORS. Use different ports for the chat model, Caramel-2 and the WebSocket.

In a second terminal, choose one example. Each writes a new file and refuses to overwrite it.

```sh
node realtime/pipe.mjs --ask "Tell me a short story about a moonlit train." --llm-port 8080 --out train.wav
printf 'The train is here. Save me a seat.' | node realtime/pipe.mjs --out seat.wav
```

`pipe.mjs` also accepts plain streaming stdin or chat-completions SSE with `--openai`. With `--raw` it writes signed little-endian PCM to stdout as packets arrive. Change `24000` to `48000` for full Caramel-2.

```sh
ollama run qwen2.5:0.5b "Tell me a story in five sentences." |
  node realtime/pipe.mjs --raw |
  ffplay -nodisp -autoexit -f s16le -ar 24000 -ch_layout mono -i -
```

The command above needs Ollama, the selected language model and ffplay. Timing information goes to stderr. Skip empty text deltas from your LLM. An empty text message explicitly finishes the turn.

## WebSocket protocol

Connect to `ws://127.0.0.1:8765/v1/tts`. Choose a voice in the URL, for example `/v1/tts?voice=otis`. The server sends `ready` with `voice`, `voices`, `engine`, `sample_rate`, `format`, `channels` and `frame_ms`. Audio is mono `pcm_s16le`, with no WAV header.

| Send one JSON object per message | Result |
| --- | --- |
| `{"text":"The tr"}` then `{"text":"ain is here. "}` | Concatenates exact fragments. Send spaces where they belong. |
| `{"flush":true}` | Commits any unfinished words now and keeps the turn open. |
| `{"text":"Next stop.","end":true}` | Commits the last part. `{"end":true}` or `{"text":""}` works too. |
| `{"cancel":true}` | Interrupts the current turn and clears pending text. Wait for `cancelled` before accepting replacement audio. |

The server sends a `phrase` JSON event with the turn number, sequence and committed text. Binary messages carry up to 20 ms of audio each, 960 bytes at 24 kHz or 1,920 at 48 kHz. A phrase can end in a shorter frame. Packets arrive in bursts as soon as inference produces samples. Queue them by sample count for playback. Start with about 100 ms in reserve and adjust for your hardware. Stop and clear your own playback buffer when interrupting, including any frames already received.

`done` includes the sample count and means all audio has been sent. The socket can immediately handle a new turn. Playback may still be running. `error` closes a rejected stream. If you already have audio from your LLM, play or relay that audio directly. This endpoint takes text as input.

### Connect your own async text generator

This example uses Python 3.11 or later, `websockets>=15` and `sounddevice`. The sender and audio reader run concurrently. Pass an async iterable of strings. For OpenAI chat completions, yield each nonempty `choices[0].delta.content`.

```python
import asyncio, json
import sounddevice as sd
from websockets.asyncio.client import connect


async def speak(tokens):
    async with connect("ws://127.0.0.1:8765/v1/tts", proxy=None) as ws:
        ready = json.loads(await ws.recv())

        async def send():
            async for text in tokens:
                if text:
                    await ws.send(json.dumps({"text": text}))
            await ws.send('{"end":true}')

        async def play():
            with sd.RawOutputStream(samplerate=ready["sample_rate"], channels=1, dtype="int16") as out:
                async for frame in ws:
                    if isinstance(frame, bytes):
                        await asyncio.to_thread(out.write, frame)
                    else:
                        event = json.loads(frame)
                        if event["type"] == "error":
                            raise RuntimeError(event["message"])
                        if event["type"] in ("done", "cancelled"):
                            return

        async with asyncio.TaskGroup() as group:
            group.create_task(send())
            group.create_task(play())
```

For an [ElevenLabs-style](https://elevenlabs.io/docs/api-reference/text-to-speech/v-1-text-to-speech-voice-id-stream-input) PCM client, a small compatibility endpoint is available at `/v1/text-to-speech/otis/stream-input?output_format=pcm_24000`. Use a supported local voice and the matching PCM rate. It accepts the initial space, `text`, `flush` and the final empty string. Responses carry Base64 `audio` and a final `isFinal` flag. The socket closes after that turn. Other vendor fields are ignored. Leave keys out. MP3, word alignment, vendor voice settings and the complete vendor SDK are outside this subset.

## What the models actually stream

[Caramel-2](https://github.com/naklecha/caramel-2/blob/f44268ee688ffb1d857c65905e0e35a5e5dd30f8/caramel.py#L647-L673) encodes a complete text prefix and appends an audio-start marker. Its [Python iterator](https://github.com/naklecha/caramel-2/blob/f44268ee688ffb1d857c65905e0e35a5e5dd30f8/caramel.py#L786-L797) normally yields 320 ms of speech per chunk. The [llama.cpp integration](https://github.com/ggml-org/llama.cpp/blob/b13414/tools/mtmd/mtmd-helper-gen.cpp#L5086-L5147) also accepts a fixed phrase. The WebGPU worker emits 160 ms at a time. [KittenTTS](https://github.com/KittenML/KittenTTS/blob/7dbd28f8d5183a2c1657675977813c91fb6d2c0c/kittenml/kittentts2_tiny/model.py#L212-L248) and the tiny voices render one phrase before releasing it.

The connection is bidirectional. Each phrase starts a new model generation. Later text cannot change speech already committed. The [splitter](../docs/live/segment.mjs) uses punctuation, a 180 ms pause, and word boundaries at about nine words initially and seventeen thereafter. A long clause can be split early. For unpunctuated Caramel phrases it adds a soft pause to the synthesis input. Pitch and rhythm can change between phrases. Slow text, slow inference or competing sessions can cause audible gaps. The CPU worker discards cancelled output and finishes the active computation before starting a replacement. Caramel aborts the upstream HTTP request.

One model runs at a time. The server listens only on IPv4 loopback, checks browser origins and limits clients to eight, pending text to 4,096 characters per client, queued phrases to 64 and individual socket messages to 16 KiB. Long producers should pace their input. Use plain English. It has no user authentication. Keep it local.

## Measure it

On one Apple M5, a local [Qwen2.5 0.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) chat process streamed 51 text deltas per response through `pipe.mjs`. All 15 replies returned audio before the last delta. The table shows medians from five runs per voice. First PCM starts at the first text delta. End of synthesis starts when the client connects and includes waiting for the LLM. All servers were already running. Caramel and Captain had a warm-up. Otis began with the model loaded and its first inference included.

| Voice | First PCM | Text still arriving for | Audio duration | End of synthesis |
| --- | ---: | ---: | ---: | ---: |
| Caramel-2 Ada, five steps | 304 ms | 1,555 ms | 12.96 s | 7.54 s |
| KittenTTS Otis | 662 ms | 419 ms | 15.33 s | 5.58 s |
| Instant Captain | 119 ms | 953 ms | 13.35 s | 1.22 s |

First PCM is the first packet at the client. The earliest sample above −40 dBFS in the recording came a median of 73 ms into Ada's audio, 92 ms into Otis's and 53 ms into Captain's. The browser adds 100 ms of scheduling buffer. Device latency varies.

The prompt requested a three-word opening sentence. A 40-word input with no punctuation, sent four characters every 65 ms, took 877 ms to first PCM in a separate Caramel run. These are examples from one machine. A short or fast LLM reply can finish before the first sound.

```sh
node --test realtime/test.mjs
node realtime/check.mjs --repeat 3 --out otis.wav
node realtime/check.mjs --instant --out captain.wav
node realtime/check.mjs --caramel-port 8172 --repeat 3 --out ada.wav
```

`check.mjs` uses a warm-up and a repeatable **paced** input. It reports the first phrase, first PCM, first packet exceeding −40 dBFS, last fragment, total generation time, audio duration and estimated underrun with a 100 ms lead. It also interrupts a separate turn and checks reuse. For the real Qwen measurement, use `pipe.mjs --ask` with [the recorded prompt and timings](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.5.0/measurements.json).

To reproduce the ZIP from source, run `npm ci --prefix realtime --ignore-scripts` followed by `python realtime/pack.py build/Caramel-Live.zip`. For the edition with the story model, use `python realtime/pack.py --story build/Caramel-Live-Story.zip`.

Caramel-2 by [Cloudy](https://cloudy.so) and [KittenTTS 2 Nano](https://huggingface.co/KittenML/kitten-tts-2-nano) by KittenML. See [NOTICE](../NOTICE), [bundled licenses](../docs/NOTICES.txt) and [ws](https://github.com/websockets/ws). Only use voices you have permission to synthesize.
