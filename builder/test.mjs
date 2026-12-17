import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./archive.js";
import "./gguf.js";
import "./inference.js";

for (const file of ["core.wasm", "fused.wasm"]) {
  const code = readFileSync(new URL(file, import.meta.url));
  const skip = file === "fused.wasm" && !WebAssembly.validate(code);
  test(file + " has no imports and handles matrix tails", { skip }, async () => {
    const { instance, module } = await WebAssembly.instantiate(code);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    const w = instance.exports,
      ptr = Number(w.__heap_base);
    w.memory.grow(16);
    const dims = [
      [3, 19, 21],
      [6, 64, 512],
      [5, 35, 531],
      [1, 1, 2048],
      [17, 35, 1024],
    ];
    for (const [m, n, k] of dims) {
      const A = new Float32Array(w.memory.buffer, ptr, m * k);
      const B = new Float32Array(w.memory.buffer, ptr + A.byteLength, n * k);
      const C = new Float32Array(w.memory.buffer, ptr + A.byteLength + B.byteLength, m * n);
      A.forEach((_, i) => (A[i] = Math.sin(i * 3.75)));
      B.forEach((_, i) => (B[i] = Math.cos(i * 0.44) * 0.1));
      C.fill(NaN);
      w.product(A.byteOffset, B.byteOffset, C.byteOffset, m, n, k);
      for (let i = 0; i < m; i++)
        for (let j = 0; j < n; j++) {
          let value = 0;
          for (let t = 0; t < k; t++) value += A[i * k + t] * B[j * k + t];
          assert.ok(Math.abs(C[i * n + j] - value) < 0.0001);
        }
    }
  });

  test(file + " round-trips virtual rows at Q4_0", { skip }, async () => {
    const {
      instance: { exports: w },
    } = await WebAssembly.instantiate(code);
    w.memory.grow(1);
    const a = Number(w.__heap_base),
      b = a + 8192,
      c = b + 1152;
    const x = new Float32Array(w.memory.buffer, a, 2048);
    const y = new Float32Array(w.memory.buffer, c, 2048);
    for (let i = 0; i < x.length; i++) x[i] = ((i % 16) - 8) * 0.25;
    w.q4(a, b, 2048);
    w.unpack(b, c, 2048, 2);
    assert.deepEqual(x, y);
  });
}

test("rejects short or invalid GGUF data, names, and non-Desktop input", async () => {
  assert.throws(() => CarG.parse(new Uint8Array(8)));
  for (const name of ["reference", "1name", "Pilot", "<a>", "a".repeat(25)]) {
    await assert.rejects(CarG.save({}, {}, { name }), /name/);
  }
  globalThis.CarPackage = JSON.parse(readFileSync(new URL("desktop.json", import.meta.url)));
  await assert.rejects(CarZ.open(new Blob(["wrong"])));
});
