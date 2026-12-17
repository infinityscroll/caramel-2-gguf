// Read Caramel-2's verified GGUF v3 pair and emit bake.py's single-voice slim format.
// All large input slices alias their original file. No Node or DOM dependencies.
(() => {
  "use strict";

  const TOKEN = "token_embd.weight",
    FUSION = "a.gen.fusion.weight";
  const ORIGINAL = "caramel.original_fusion.weight";
  const VOCAB = 73448,
    HIDDEN = 2048,
    ROW = (HIDDEN / 32) * 18;
  const MAGIC = 0x46554747,
    STRING = 8,
    ARRAY = 9;
  const SIZES = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];
  // GGML type -> [values per block, bytes per block].
  const BLOCKS = new Map([
    [0, [1, 4]],
    [1, [1, 2]],
    [2, [32, 18]],
    [8, [32, 34]],
  ]);
  const ARRAYS = new Map([
    ["tokenizer.ggml.tokens", STRING],
    ["tokenizer.ggml.scores", 6],
    ["tokenizer.ggml.token_type", 5],
  ]);
  const encoder = new TextEncoder(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  const align = (n) => Math.ceil(n / 32) * 32;

  function check(condition, message) {
    if (!condition) throw new Error("Caramel GGUF: " + message);
  }

  function parse(bytes) {
    check(bytes instanceof Uint8Array, "expected Uint8Array");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const fields = new Map(),
      tensors = new Map();
    let pos = 0;

    function skip(n) {
      check(Number.isSafeInteger(n) && n >= 0 && n <= bytes.length - pos, "truncated file");
      pos += n;
      return pos - n;
    }
    const u32 = () => view.getUint32(skip(4), true);
    function u64() {
      const lo = u32();
      check(u32() === 0, "input exceeds supported size");
      return lo;
    }
    function text() {
      const start = skip(u64());
      return decoder.decode(bytes.subarray(start, pos));
    }

    check(u32() === MAGIC && u32() === 3, "expected GGUF v3");
    const nTensors = u64(),
      nFields = u64();
    for (let i = 0; i < nFields; ++i) {
      const start = pos,
        key = text(),
        type = u32();
      check(!fields.has(key), "duplicate key " + key);
      let prefix;
      if (type === ARRAY) {
        const kind = u32(),
          count = u64(),
          begin = pos;
        // Retain the vocabulary before the release's virtual speaker tokens.
        // Even the string list needs only its length prefixes, no token decoding.
        let end;
        if (kind === STRING) {
          for (let j = 0; j < count; ++j) {
            skip(u64());
            if (j + 1 === VOCAB) end = pos;
          }
        } else {
          check(SIZES[kind], "unsupported array type");
          skip(SIZES[kind] * count);
          end = begin + SIZES[kind] * VOCAB;
        }
        if (ARRAYS.has(key)) {
          check(kind === ARRAYS.get(key) && count >= VOCAB, "invalid " + key);
          prefix = bytes.subarray(begin, end);
        }
      } else if (type === STRING) {
        skip(u64());
      } else {
        check(SIZES[type], "unsupported field type");
        if (key === "general.alignment") check(u32() === 32, "unsupported alignment");
        else skip(SIZES[type]);
      }
      fields.set(key, { raw: bytes.subarray(start, pos), prefix });
    }

    for (let i = 0; i < nTensors; ++i) {
      const name = text(),
        rank = u32();
      check(rank >= 1 && rank <= 4 && !tensors.has(name), "invalid tensor " + name);
      const shape = Array.from({ length: rank }, u64).reverse();
      const type = u32(),
        offset = u64(),
        block = BLOCKS.get(type);
      check(
        block && offset % 32 === 0 && shape.every(Boolean) && shape.at(-1) % block[0] === 0,
        "invalid tensor layout for " + name,
      );
      const length = (shape.reduce((n, dim) => n * dim, 1) / block[0]) * block[1];
      tensors.set(name, { name, shape, type, offset, length });
    }
    const base = align(pos);
    let end = base;
    for (const t of tensors.values()) {
      const start = base + t.offset;
      end = start + t.length;
      check(end <= bytes.length, "truncated tensor " + t.name);
      t.bytes = bytes.subarray(start, end);
    }
    return { tensors, fields };
  }

  // Compose header fragments and tensor views, then allocate each output once.
  class Parts {
    constructor() {
      this.parts = [];
      this.length = 0;
    }
    add(bytes) {
      this.parts.push(bytes);
      this.length += bytes.length;
    }
    number(value, size = 4) {
      const b = new Uint8Array(size);
      new DataView(b.buffer).setUint32(0, value, true);
      this.add(b);
    }
    string(value) {
      const bytes = encoder.encode(value);
      this.number(bytes.length, 8);
      this.add(bytes);
    }
    key(key, type) {
      this.string(key);
      this.number(type);
    }
    array(key, type, count) {
      this.key(key, ARRAY);
      this.number(type);
      this.number(count, 8);
    }
    pad() {
      const n = align(this.length) - this.length;
      if (n) this.add(new Uint8Array(n));
    }
    finish() {
      const result = new Uint8Array(this.length);
      let p = 0;
      for (const part of this.parts) {
        result.set(part, p);
        p += part.length;
      }
      return result;
    }
  }

  function tokenizer(header, fields, name, rows) {
    const tokens = Array.from({ length: rows }, (_, k) => "<|caramel_" + name + "_" + k + "|>");
    for (const [key, type] of ARRAYS) {
      header.array(key, type, VOCAB + rows);
      header.add(fields.get(key).prefix);
      if (type === STRING) {
        for (const token of tokens) header.string(token);
      } else {
        const values = new Uint8Array(rows * 4),
          view = new DataView(values.buffer);
        for (let k = 0; k < rows; ++k) {
          if (type === 6) view.setFloat32(4 * k, -1e9, true);
          else view.setInt32(4 * k, 4, true); // USER_DEFINED
        }
        header.add(values);
      }
    }
    const prefix = tokens.join("");
    header.key("tokenizer.chat_template.tts", STRING);
    header.string(
      "{% if voice == '" +
        name +
        "' or voice == '' %}" +
        prefix +
        "{% else %}" +
        prefix +
        "{% endif %}{{ messages[0]['content'] }}",
    );
    header.array("tokenizer.chat_templates", STRING, 1);
    header.string("tts");
  }

  function write(model, name, rows, id, replacement, data) {
    const main = replacement === TOKEN;
    const kept = [];
    for (const [key, field] of model.fields) {
      if (
        key.startsWith("GGUF.") ||
        key.startsWith("caramel.") ||
        key.startsWith("clip.audio.") ||
        key === "clip.has_audio_encoder" ||
        ARRAYS.has(key) ||
        key === "tokenizer.chat_template.tts" ||
        key === "tokenizer.chat_templates"
      )
        continue;
      kept.push(field.raw);
    }
    const tensors = [];
    for (const t of model.tensors.values()) {
      if (t.name !== replacement && t.name !== ORIGINAL && !t.name.startsWith("a.vae.")) {
        tensors.push(t);
      }
    }

    const header = new Parts(),
      payload = new Parts();
    header.number(MAGIC);
    header.number(3);
    header.number(tensors.length + 1, 8);
    header.number(kept.length + (main ? 7 : 3), 8);
    for (const field of kept) header.add(field);
    if (!main) {
      header.key("clip.has_audio_encoder", 7);
      header.add(Uint8Array.of(0));
    }
    header.key("caramel.pair_id", STRING);
    header.string(id);
    header.array("caramel.voices", STRING, 1);
    header.string(name);
    if (main) tokenizer(header, model.fields, name, rows);

    function tensor(name, shape, type, ...parts) {
      header.string(name);
      header.number(shape.length);
      for (let i = shape.length - 1; i >= 0; --i) header.number(shape[i], 8);
      header.number(type);
      header.number(payload.length, 8);
      for (const part of parts) payload.add(part);
      payload.pad();
    }
    for (const t of tensors) tensor(t.name, t.shape, t.type, t.bytes);
    if (main) {
      const base = model.tensors.get(TOKEN).bytes.subarray(0, VOCAB * ROW);
      tensor(TOKEN, [VOCAB + rows, HIDDEN], 2, base, data);
    } else {
      tensor(FUSION, [HIDDEN, HIDDEN * 2], 1, data);
    }
    header.pad();
    for (const part of payload.parts) header.add(part);
    return header.finish();
  }

  async function pairId(name, rows, embeddings, fusion) {
    // Exact json.dumps({name: rows}) spacing is part of bake.py's digest.
    const input = new Parts();
    input.add(encoder.encode('{"' + name + '": ' + rows + "}"));
    input.add(embeddings);
    input.add(fusion);
    input.add(encoder.encode("slim"));
    const hash = await globalThis.crypto.subtle.digest("SHA-256", input.finish());
    return Array.from(new Uint8Array(hash, 0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function save(main, audio, { name, embeddings, fusion }) {
    check(
      typeof name === "string" && /^[a-z][a-z0-9_-]{0,23}$/.test(name) && name !== "reference",
      "invalid voice name",
    );
    const rows = embeddings.length / ROW;
    check(
      embeddings instanceof Uint8Array && Number.isInteger(rows) && rows >= 15 && rows <= 77,
      "expected 15 to 77 Q4_0 embedding rows",
    );
    check(
      fusion instanceof Uint8Array && fusion.length === HIDDEN * HIDDEN * 4,
      "expected 2048 by 4096 F16 fusion matrix",
    );
    const token = main.tensors.get(TOKEN);
    check(
      token?.type === 2 &&
        token.shape[1] === HIDDEN &&
        token.shape[0] >= VOCAB &&
        audio.tensors.has(FUSION) &&
        audio.tensors.has(ORIGINAL),
      "expected the full Caramel-2 pair",
    );
    const id = await pairId(name, rows, embeddings, fusion);
    return {
      main: write(main, name, rows, id, TOKEN, embeddings),
      audio: write(audio, name, rows, id, FUSION, fusion),
      id,
    };
  }

  globalThis.CarG = { parse, save };
})();
