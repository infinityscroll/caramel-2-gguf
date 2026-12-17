// Exercise raw and embedded voices offline with the same JS API as a browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = filename => fs.readFileSync(path.join(__dirname, filename));
const source = read("decoder.js").toString("ascii");
const engine = code => vm.runInThisContext("(function () {\n" + code + "\nreturn Captain; })()");
const decoder = engine(source);
const prompts = [
  "Type a new line and make this picture speak.",
  "I have 3 new messages.",
  "Can I try another voice?",
];
assert.equal(decoder.size, 745776);
assert.throws(() => decoder.speak("Hello."), /Load a voice/);
assert.throws(() => decoder.load(new Uint8Array(256)), /size/);
assert.throws(() => decoder.load(new Uint8Array(decoder.size).fill(255)), /parameters/);

let previous;
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ["captain", "ada"]) {
  const bytes = read("../../build/lite/" + name + ".bin");
  const padded = new Uint8Array(bytes.length + 3);
  padded.set(bytes, 1);
  decoder.load(padded.subarray(1, 1 + bytes.length));
  padded.fill(0);
  const embedded = engine(source.replace("var text = null;", 'var text = "' + bytes.toString("base64") + '";'));
  for (const text of prompts) {
    const a = decoder.speak(text), b = embedded.speak(text);
    assert.equal(a.sampleRate, 24000);
    assert.ok(a.pcm instanceof Int16Array);
    assert.deepEqual(a, b);
    assert.ok(a.pcm.length > 10000);
    assert.ok(a.pcm.some(sample => Math.abs(sample) > 2000));
    let end = 0;
    for (const word of a.words) {
      assert.ok(word.start >= end && word.end > word.start);
      end = word.end;
    }
    assert.ok(end <= a.pcm.length / a.sampleRate);
  }
  const normal = decoder.speak("Play this back.");
  const fast = decoder.speak("Play this back.", {rate: 1.3});
  const low = decoder.speak("Play this back.", {pitch: -3});
  assert.ok(fast.pcm.length < normal.pcm.length);
  assert.notDeepEqual(normal.pcm, low.pcm);
  if (previous) assert.notDeepEqual(previous.pcm, normal.pcm);
  previous = normal;
  assert.throws(() => decoder.speak(""), /English/);
  assert.throws(() => decoder.speak("x".repeat(241)), /240/);
  assert.throws(() => decoder.speak("Hello", {rate: Infinity}), /rate/);
  assert.throws(() => decoder.speak("Hello", {pitch: NaN}), /pitch/);
  console.log(name, bytes.length, "bytes, raw and embedded clips matched");
}
