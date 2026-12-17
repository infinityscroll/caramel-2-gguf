# Write the next sentence on demand

[Try Story mode](https://infinityscroll.github.io/caramel-2-gguf/live/#story). Give it an opening in English and choose **Tell a story**. A small language model continues the opening, token by token, on the CPU. The speech worker can run alongside it. Choose **New ending** to sample a different continuation.

The writer uses [Privoid TinyStories 30M](https://huggingface.co/Privoid-ai/Privoid-TinyStories-30M/tree/06a967f264da1c57015bf1f4e529fad0a7b706d4), a model trained to continue children's stories. It can repeat itself, invent details and leave the story unfinished. Use a story opening instead of a question. The [model card](PRIVOID.md) describes its training and limitations.

## Use the worker

Serve [worker.mjs](../../docs/live/story/worker.mjs) and [story.bin](../../docs/live/story/story.bin) together from a trusted HTTPS origin or loopback server. The 24,401,084-byte file includes the tokenizer and 1,025-byte SIMD kernel. The module checks the entire file against a pinned SHA-256 digest before using it.

```js
const prompt = 'One morning, the picture on the wall began to talk.';
const worker = new Worker('./story/worker.mjs', {type:'module'});
const output = document.createTextNode(prompt);
document.body.append(output);
worker.onmessage = ({data: msg}) => {
  if (msg.type === 'ready') worker.postMessage({kind:'write',prompt,seed:42,max:102});
  if (msg.type === 'delta') output.appendData(msg.text);
  if (msg.type === 'done') console.log('Story complete');
  if (msg.type === 'error') console.error(msg.message);
};
worker.postMessage({kind:'load'});
```

- `write` decodes the continuation immediately. Each `delta.text` contains only the new piece. Retain spaces.
- `start` takes the same options but pauses on a sentence-ending punctuation token and emits `boundary`. Send `{kind:'next'}` to keep decoding from the same cache position. [The player](../../docs/live/player.mjs) asks for another sentence once a speech phrase has started and the remaining scheduled playback is at most 2.5 seconds. No token delay is added. The story's last-text metric includes these waits.
- `seed` is an integer. `max` defaults to 80 and limits the continuation. The model has a 512-token context including the opening. The sampler uses temperature 0.75, the top 40 candidates, a 0.93 probability cutoff and a penalty on repeated four-token sequences.
- Wait for `done` before another request. Terminate the worker to abandon generation. The page keeps speech playback separate so it can discard queued samples immediately.

## Rebuild

Run these commands from the repository root with Node 22.18 or newer. No framework is required. The packer downloads hash-pinned source files from the upstream model repository, quantizes the weights in groups of 64 and verifies the result. For an offline build, supply a directory containing the original `model.safetensors` and `tokenizer.model` as the second argument after the output directory.

```sh
node web/story/pack.mjs build/story
cmp build/story/story.bin docs/live/story/story.bin
node --test web/story/test.mjs
```

To rebuild the kernel, run `ZIG=/path/to/zig sh web/story/compile.sh` with Zig 0.14.1 before packing. The decoder has eight layers with eight heads, 512 hidden dimensions, a 1,408-dimensional feed-forward layer and tied embeddings. It expands six-bit groups once at load and uses floating-point activations.

## Check the measurements

`node web/story/check.mjs docs/live/story chrome firefox webkit` starts a loopback server, loads the model and turns off network access before three new prompts and a repeat. It requires the development dependencies in `web` and the corresponding Playwright browsers. On an Apple M5 the first warm token took 22–54 ms across three short prompts per browser. This is text-generation latency only.

For an independent comparison, use NumPy 2.2.6 and SentencePiece 0.2.1 with `python web/story/verify.py /path/to/originals`. On six prompts the packed model matched 84 of 85 next-token top choices from the unquantized NumPy reference, with mean KL divergence 0.001846 nats. The four-bit trial matched 78 of 85. These small checks cover numerical agreement and the tokenizer. They do not establish story quality.

See [NOTICE](NOTICE) and [LICENSE](LICENSE).
