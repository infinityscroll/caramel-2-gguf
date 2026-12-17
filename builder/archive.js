/* Offline Caramel-2 Desktop reader and personal export. Runs in a worker.
   The parser accepts only the pinned archive. */
(() => {
  "use strict";

  const SIZE = 988909827;
  const SHA = "27876fcaa5be1325c0032e89bdc036bbbb6aec9d84a9ca39785c97492b1a6910";
  const MAIN = "models/caramel-2-Q4_0.gguf";
  const AUDIO = "models/mmproj-caramel-2-Q4_0.gguf";
  const ROOT = "Caramel-2/";
  const CHUNK = 4 * 1024 * 1024;
  const opened = new WeakMap();
  const enc = new TextEncoder(),
    dec = new TextDecoder();
  const noop = () => {};
  const view = (a) => new DataView(a.buffer, a.byteOffset, a.byteLength);
  const read = (file, start, end) => file.read(start, end);

  // On WebKit a blob worker may have an opaque origin when the HTML is
  // opened from disk. Let the owning window read each range and transfer
  // its buffer. The compiler never needs a second 1 GB archive in memory.
  function restoreIndex(input, offset, footer) {
    const size = offset + footer.length;
    return {
      size,
      async read(a, b) {
        check(a >= 0 && b <= size && b >= a);
        if (b <= offset) return input.read(a, b);
        if (a >= offset) return footer.subarray(a - offset, b - offset);
        const result = new Uint8Array(b - a);
        result.set(await input.read(a, offset));
        result.set(footer.subarray(0, b - offset), offset - a);
        return result;
      },
    };
  }

  // FIPS 180-4 SHA-256. Hash one chunk at a time so a large File never needs
  // one contiguous buffer and model checksums need no extra model-sized copy.
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
    0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
    0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
    0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2,
  ]);
  const ror = (n, b) => (n >>> b) | (n << (32 - b));
  function compress(state, w, bytes) {
    const dv = view(bytes);
    for (let p = 0; p + 64 <= bytes.length; p += 64) {
      for (let j = 0; j < 16; j++) w[j] = dv.getUint32(p + 4 * j);
      for (let j = 16; j < 64; j++) {
        const x = w[j - 15],
          y = w[j - 2];
        const s0 = ror(x, 7) ^ ror(x, 18) ^ (x >>> 3);
        const s1 = ror(y, 17) ^ ror(y, 19) ^ (y >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
      }
      let a = state[0],
        b = state[1],
        c = state[2],
        d = state[3];
      let e = state[4],
        f = state[5],
        g = state[6],
        h = state[7];
      for (let j = 0; j < 64; j++) {
        const s1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
        const s0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
        const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
        const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) | 0;
      }
      state[0] += a;
      state[1] += b;
      state[2] += c;
      state[3] += d;
      state[4] += e;
      state[5] += f;
      state[6] += g;
      state[7] += h;
    }
  }

  // Slicing-by-four ZIP CRC-32 for changed files.
  const table = new Uint32Array(1024);
  for (let n = 0; n < 256; n++) {
    let v = n;
    for (let t = 0; t < 1024; t += 256) {
      for (let b = 0; b < 8; b++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
      table[t + n] = v;
    }
  }
  function crc32(crc, bytes) {
    const dv = view(bytes);
    let j = 0;
    for (; j + 4 <= bytes.length; j += 4) {
      const v = crc ^ dv.getUint32(j, true);
      crc =
        table[768 + (v & 255)] ^
        table[512 + ((v >>> 8) & 255)] ^
        table[256 + ((v >>> 16) & 255)] ^
        table[v >>> 24];
    }
    for (; j < bytes.length; j++) crc = (crc >>> 8) ^ table[(crc ^ bytes[j]) & 255];
    return crc;
  }

  async function digest(input, progress = noop) {
    const file = typeof input.read === "function";
    const n = file ? input.size : input.length;
    const state = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    const w = new Int32Array(64);
    const remainder = n % 64,
      tail = new Uint8Array(remainder < 56 ? 64 : 128);
    let crc = -1;
    for (let start = 0; start < n; start += CHUNK) {
      const end = Math.min(start + CHUNK, n);
      const bytes = file ? await read(input, start, end) : input.subarray(start, end);
      if (bytes.length !== end - start) throw Error("The download is incomplete.");
      compress(state, w, bytes);
      if (!file) crc = crc32(crc, bytes);
      if (end === n) tail.set(bytes.subarray(bytes.length - remainder));
      progress(end / n);
    }
    tail[remainder] = 0x80;
    view(tail).setUint32(tail.length - 8, Math.floor(n / 0x20000000));
    view(tail).setUint32(tail.length - 4, n * 8);
    compress(state, w, tail);
    const sha256 = Array.from(state, (x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
    return { sha256, crc: ~crc >>> 0 };
  }

  function check(ok) {
    if (!ok)
      throw Error("This copy of Caramel-2 Desktop is incomplete or has changed. Choose the original ZIP.");
  }

  // The pinned archive has no extra fields, comments, descriptors or ZIP64.
  // Each local file consists of 30 fixed bytes, the UTF-8 path and raw DEFLATE.
  async function directory(file) {
    const end = await read(file, file.size - 22, file.size);
    const footer = view(end);
    check(footer.getUint32(0, true) === 0x06054b50);
    const first = footer.getUint32(16, true);
    const bytes = await read(file, first, file.size - 22),
      dv = view(bytes);
    const entries = new Map();
    let offset = 0;
    for (let p = 0; p < bytes.length;) {
      const len = dv.getUint16(p + 28, true);
      const header = bytes.slice(p, p + 46 + len);
      const path = dec.decode(header.subarray(46));
      const start = offset + 30 + len;
      const size = dv.getUint32(p + 24, true);
      const stop = start + dv.getUint32(p + 20, true);
      check(
        dv.getUint32(p, true) === 0x02014b50 &&
          dv.getUint32(p + 42, true) === offset &&
          dv.getUint16(p + 10, true) === 8 &&
          path.startsWith(ROOT),
      );
      entries.set(path.slice(ROOT.length), { header, offset, start, stop, size });
      offset = stop;
      p += header.length;
    }
    check(offset === first && entries.size === footer.getUint16(10, true));
    return { file, entries, end };
  }

  // Stream straight into the single model-sized allocation. Avoid Response
  // aggregation, which can retain every chunk as well as the final array.
  async function inflate(zip, path, progress = noop) {
    const { start, stop, size } = zip.entries.get(path);
    let decoder;
    try {
      decoder = new DecompressionStream("deflate-raw");
    } catch {
      throw Error("This browser needs support for raw DEFLATE. Try a current desktop browser.");
    }
    let next = start;
    const stream = new ReadableStream({
      async pull(controller) {
        if (next >= stop) return controller.close();
        const last = Math.min(next + CHUNK, stop);
        controller.enqueue(await read(zip.file, next, last));
        next = last;
      },
    }).pipeThrough(decoder);
    const reader = stream.getReader();
    const out = new Uint8Array(size);
    let pos = 0,
      last = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      check(pos + value.length <= size);
      out.set(value, pos);
      pos += value.length;
      if (pos - last >= CHUNK) {
        progress(pos / size);
        last = pos;
      }
    }
    check(pos === size);
    progress(1);
    return out;
  }

  async function open(file, progress = noop) {
    if (file instanceof Blob) {
      const blob = file;
      file = { size: blob.size, read: async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()) };
    }
    check(file && typeof file.read === "function");
    // The v0.2 ZIP appends this HTML tool to the immutable desktop package.
    // Reconstitute that package using a trusted index, ignoring the entire
    // appendage. Every byte consumed or copied is covered by a pinned hash.
    let expected = SHA;
    if (file.size !== SIZE) {
      const { offset, hash, index } = globalThis.CarPackage;
      check(file.size > offset && file.size < offset + 2 * 1024 * 1024);
      const directory = Uint8Array.from(atob(index), (c) => c.charCodeAt(0));
      file = restoreIndex(file, offset, directory);
      expected = hash;
    }
    const message = "Verifying Caramel-2 Desktop";
    progress(0, message);
    const hash = await digest(file, (f) => progress(0.4 * f, message));
    check(hash.sha256 === expected);
    const zip = await directory(file);
    const main = await inflate(zip, MAIN, (f) => progress(0.4 + 0.2 * f, "Opening the speech model"));
    const audio = await inflate(zip, AUDIO, (f) => progress(0.6 + 0.4 * f, "Opening the audio model"));
    const result = { main, audio };
    opened.set(result, zip);
    return result;
  }

  function validatePair(main, audio, name) {
    if (typeof name !== "string" || !/^[a-z][a-z0-9_-]{0,23}$/.test(name) || name === "reference") {
      throw Error(
        "Choose a short lowercase voice name starting with a letter. The name reference is reserved.",
      );
    }
    for (const bytes of [main, audio]) {
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.length < 24 ||
        bytes.length > SIZE ||
        view(bytes).getUint32(0, true) !== 0x46554747 ||
        view(bytes).getUint32(4, true) !== 3
      ) {
        throw Error("The compiler needs two complete GGUF models.");
      }
    }
  }

  async function replacements(zip, main, audio, name, progress) {
    const changed = new Map();
    const text = async (path) => dec.decode(await inflate(zip, path));
    async function add(path, data, report) {
      const bytes = typeof data === "string" ? enc.encode(data) : data;
      const { sha256, crc } = await digest(bytes, report);
      changed.set(path, { bytes, crc, sha256 });
      return { name: path.slice("models/".length), size: bytes.length, sha256 };
    }

    const weights = [
      await add(MAIN, main, (f) => progress(0.38 * f, "Checking the new speech model")),
      await add(AUDIO, audio, (f) => progress(0.38 + 0.55 * f, "Checking the new audio model")),
    ];
    progress(0.94, "Updating the desktop editor");
    await add(
      "licenses/weights.json",
      JSON.stringify({ private: true, preset: name, weights }, null, 2) + "\n",
    );

    const editor = await text("editor/index.html");
    const original = 'const presets = ["ada", "emil", "sage"], full = true;';
    check(editor.includes(original));
    await add(
      "editor/index.html",
      editor
        .replace(/<a id="buildVoice"[^>]+>[^<]*<\/a>/, "")
        .replace(original, "const presets = " + JSON.stringify([name]) + ", full = false;")
        .replace("Local · 48 kHz", "Personal voice · Local · 48 kHz"),
    );

    const instructions = await text("START HERE.txt");
    const usage = [
      "Type a short English sentence and press Speak. Choose Save WAV to keep",
      "a take. The editor can open a plain text file and read it one section",
      "at a time. Fast mode can drop words. Check the result before use.",
      "",
      "This personal export contains one voice named " + name + ".",
      "Anyone with these files can generate new speech in this voice.",
      "Keep the ZIP and extracted folder private. Share them only with the",
      "speaker's specific permission. To make another voice, open the original",
      "Desktop ZIP in the compiler again.",
      "",
      "",
    ].join("\n");
    check(instructions.includes("Type a short English sentence") && instructions.includes("Need help?"));
    await add(
      "START HERE.txt",
      instructions
        .replace("Caramel-2 for llama.cpp", "Caramel-2 for llama.cpp\nPersonal voice export")
        .replace(/Type a short English sentence[\s\S]*?(?=Need help\?)/, usage)
        .replace("compiled synthetic voices", "a compiled personal voice"),
    );

    const lines = (await text("SHA256SUMS")).trimEnd().split("\n");
    check(lines.length === zip.entries.size - 1);
    const sums = lines.map((line) => {
      const path = line.slice(66);
      check(zip.entries.has(path));
      return changed.has(path) ? changed.get(path).sha256 + "  " + path : line;
    });
    await add("SHA256SUMS", sums.join("\n") + "\n");
    return changed;
  }

  async function pack(zip, changed) {
    const parts = [],
      headers = [];
    let offset = 0,
      length = 0;
    for (const [path, entry] of zip.entries) {
      // Keep Unix mode, timestamps, platform and names from the pinned ZIP.
      const head = entry.header.slice(),
        dv = view(head);
      dv.setUint32(42, offset, true);
      const replacement = changed.get(path);
      if (replacement) {
        const { bytes, crc } = replacement;
        dv.setUint16(10, 0, true); // Store. The quantized models compress poorly.
        dv.setUint32(16, crc, true);
        dv.setUint32(20, bytes.length, true);
        dv.setUint32(24, bytes.length, true);
        const local = new Uint8Array(30 + head.length - 46);
        view(local).setUint32(0, 0x04034b50, true);
        local.set(head.subarray(6, 32), 4);
        local.set(head.subarray(46), 30);
        parts.push(local, bytes);
        offset += local.length + bytes.length;
      } else {
        parts.push(await read(zip.file, entry.offset, entry.stop));
        offset += entry.stop - entry.offset;
      }
      headers.push(head);
      length += head.length;
    }
    const end = zip.end.slice();
    view(end).setUint32(12, length, true);
    view(end).setUint32(16, offset, true);
    return new Blob([...parts, ...headers, end], { type: "application/zip" });
  }

  async function save(source, { main, audio, name }, progress = noop) {
    const zip = opened.get(source);
    if (!zip) throw Error("Open the original Caramel-2 Desktop ZIP again before saving.");
    validatePair(main, audio, name);
    progress(0, "Checking the new speech model");
    const changed = await replacements(zip, main, audio, name, progress);
    progress(0.96, "Packing your private copy");
    const result = await pack(zip, changed);
    progress(1, "Your ZIP is ready");
    return result;
  }

  globalThis.CarZ = Object.freeze({ open, save });
})();
