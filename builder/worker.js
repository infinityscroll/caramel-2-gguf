/* This worker has no networking, URL imports, storage or DOM access. */
"use strict";
const from64 = (encoded) => Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
const progress = (low, high) => (part, message) =>
  postMessage({ done: low + (high - low) * Math.min(1, Math.max(0, part)), message });

async function makePair(source, name, pcm) {
  const main = CarG.parse(source.main);
  const audio = CarG.parse(source.audio);
  const fast = from64("__FUSED_WASM__");
  const code = WebAssembly.validate(fast) ? fast : from64("__STRICT_WASM__");
  const { instance } = await WebAssembly.instantiate(code);
  const compile = CarVoice(instance, main, audio, progress(0.3, 0.82));
  const { embeddings, fusion } = compile(pcm);
  postMessage({ done: 0.82, message: "Writing the two GGUF files" });
  return CarG.save(main, audio, { name, embeddings, fusion });
}

function localSource(size, port) {
  // Each stage reads serially. Only one range can be outstanding.
  return {
    size,
    read(a, b) {
      return new Promise((resolve, reject) => {
        port.onmessage = ({ data }) => {
          if (!data || data.byteLength !== b - a)
            reject(Error("The ZIP changed or could not be read. Select it again."));
          else resolve(new Uint8Array(data));
        };
        port.postMessage([a, b]);
      });
    },
  };
}

self.onmessage = async ({ data: { size, port, name, pcm } }) => {
  try {
    if (!/^[a-z][a-z0-9_-]{0,23}$/.test(name) || name === "reference")
      throw Error("Use a short lowercase name.");
    const source = await CarZ.open(localSource(size, port), progress(0, 0.3));
    const pair = await makePair(source, name, pcm);
    source.main = source.audio = null;
    const result = await CarZ.save(source, { ...pair, name }, progress(0.83, 1));
    postMessage({ result, id: pair.id });
  } catch (error) {
    postMessage({
      error:
        error instanceof RangeError
          ? "The browser ran out of room. Close other tabs and try on a desktop with more memory."
          : String(error.message || error),
    });
  } finally {
    port.close();
    self.close();
  }
};
