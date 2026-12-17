// Decode one voice using the same classic script as the website.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const [decoder, weights, prompts, out] = process.argv.slice(2);
const source = fs.readFileSync(decoder, "utf8");
const engine = vm.runInThisContext(source + "\nCaptain;");
engine.load(fs.readFileSync(weights));
const lines = fs.readFileSync(prompts, "utf8").trim().split(/\r?\n/);
const trials = [];
fs.mkdirSync(out, {recursive:true});

for (const [id, text] of lines.entries()) {
  const start = performance.now();
  const {pcm, sampleRate, words} = engine.speak(text);
  const elapsed = performance.now() - start;
  const file = id + ".wav";
  const b = Buffer.alloc(44 + pcm.byteLength);
  b.write("RIFF", 0);
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(2 * sampleRate, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(pcm.byteLength, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(pcm[i], 44 + 2 * i);
  fs.writeFileSync(path.join(out, file), b);
  trials.push({file,text,elapsed,seconds:pcm.length/sampleRate,words});
}
fs.writeFileSync(path.join(out,"run.json"), JSON.stringify({trials},null,2));
