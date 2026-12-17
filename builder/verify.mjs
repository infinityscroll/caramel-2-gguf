/**
 * Exercise the exact inference kernels, GGUF writer and desktop ZIP assembler
 * with the included synthetic example. The optional argument selects the Wasm
 * runtime for compatibility tests. Requires Node 24 and no npm dependencies.
 */
import assert from "node:assert/strict";
import { createWriteStream, openAsBlob, readFileSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import "./archive.js";
import "./calibration.js";
import "./gguf.js";
import "./inference.js";

const read = (name) => readFileSync(fileURLToPath(new URL(name, import.meta.url)));
globalThis.CarPackage = JSON.parse(read("desktop.json"));
const [, , zip, output, mode = "auto"] = process.argv;
if (!zip || !output || !["auto", "strict", "fused"].includes(mode)) {
  console.error("Usage: node builder/verify.mjs Desktop.zip personal.zip [auto|strict|fused]");
  process.exit(2);
}

function captain() {
  // This fixture is a simple mono PCM16 WAV. The browser can also use
  // MediaRecorder and Web Audio decoding, mixing, resampling and trimming.
  const wav = read("../voices/captain.wav");
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(34), 16);
  const start = wav.indexOf("data") + 8;
  const n = wav.readUInt32LE(start - 4) / 2;
  return Float32Array.from({ length: n }, (_, i) => wav.readInt16LE(start + 2 * i) / 32768);
}

let last = "";
function progress(_, stage) {
  if (stage !== last) {
    last = stage;
    console.log((performance.now() / 1000).toFixed(1) + " s", stage);
  }
}
async function build(source) {
  const fast = read("fused.wasm");
  const fused = mode === "fused" || (mode === "auto" && WebAssembly.validate(fast));
  const { instance } = await WebAssembly.instantiate(fused ? fast : read("core.wasm"));
  console.log(fused ? "Relaxed SIMD" : "Standard SIMD");
  const main = CarG.parse(source.main),
    audio = CarG.parse(source.audio);
  const compile = CarVoice(instance, main, audio, progress);
  const signal = captain();
  const { embeddings, fusion } = compile(signal);
  assert.equal(embeddings.byteLength, 34 * 1152);
  assert.equal(fusion.byteLength, 2048 * 4096 * 2);
  // The correction changes only the hidden-state half of the matrix. The
  // acoustic half must match the shipped F16 representation bit for bit.
  const original = audio.tensors.get("a.gen.fusion.weight").bytes;
  for (let i = 0; i < 2048; i++) {
    let pos = (i * 4096 + 2048) * 2;
    assert.deepEqual(fusion.subarray(pos, pos + 4096), original.subarray(pos, pos + 4096));
  }
  return CarG.save(main, audio, { name: "captain", embeddings, fusion });
}
const source = await CarZ.open(await openAsBlob(zip), progress);
const pair = await build(source);
source.main = source.audio = null;
const packed = await CarZ.save(source, { ...pair, name: "captain" }, progress);
console.log("Pair", pair.id, "ZIP bytes", packed.size);
await pipeline(packed.stream(), createWriteStream(output, { flags: "wx" }));
