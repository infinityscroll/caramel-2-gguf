/* Compile one recording into a slim Caramel-2 GGUF pair on a single CPU
 * thread. The worker verifies the release before we read any tensor. */
(() => {
  "use strict";

  const D = 2048,
    hop = 2560,
    bytesPerRow = 1152;
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const align = (n) => Math.ceil(n / 64) * 64;

  function compiler(wasm, main, audio, report, inspect) {
    const nn = wasm.exports;
    // Stack-like scratch allocator. Reclaim each layer's weights and activations
    // before starting the next. Even a 12 s input fits in this fixed arena.
    const base = align(nn.__heap_base.value);
    nn.memory.grow(4096);
    const ram = nn.memory.buffer;
    const bytes = new Uint8Array(ram);
    let top = base;
    function reserve(n) {
      const ptr = top;
      top += align(n);
      check(n > 0 && top <= ram.byteLength, "The recording exceeds the workspace.");
      return ptr;
    }
    const floats = (length) => reserve(4 * length);
    const view = (ptr, length) => new Float32Array(ram, ptr, length);
    function store(data) {
      const p = reserve(data.byteLength);
      bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), p);
      return p;
    }
    function copy(x, n) {
      const p = floats(n);
      bytes.copyWithin(p, x, x + 4 * n);
      return p;
    }
    // Retain exactly one result across a temporary allocation scope.
    function keep(p, saved, n) {
      top = saved;
      const dst = floats(n);
      if (dst !== p) bytes.copyWithin(dst, p, p + 4 * n);
      return dst;
    }
    function weight(name) {
      const tensor = (
        name.startsWith("blk.") || name.startsWith("rope_") || name.startsWith("output_") ? main : audio
      ).tensors.get(name);
      check(tensor, "The model is missing " + name);
      const { bytes: data, type, shape } = tensor;
      if (type === 0) return store(data);
      const size = shape.reduce((a, b) => a * b, 1);
      const p = floats(size),
        mark = top;
      nn.unpack(store(data), p, size, type);
      top = mark;
      return p;
    }
    function words(ids) {
      const n = ids.length;
      const src = main.tensors.get("token_embd.weight");
      check(src.type === 2 && src.shape[1] === D, "Expected a Q4_0 token table.");
      const result = floats(n * D),
        mark = top,
        tmp = reserve(n * bytesPerRow);
      ids.forEach((id, i) => {
        bytes.set(src.bytes.subarray(id * bytesPerRow, (id + 1) * bytesPerRow), tmp + i * bytesPerRow);
      });
      nn.unpack(tmp, result, n * D, 2);
      top = mark;
      return result;
    }
    function mm(x, w, m, n, k) {
      const result = floats(m * n);
      nn.product(x, w, result, m, n, k);
      return result;
    }
    function linear(x, name, m, k, n, bias = false) {
      const result = floats(m * n),
        mark = top;
      nn.product(x, weight(name + ".weight"), result, m, n, k);
      if (bias) nn.bias(result, weight(name + ".bias"), m, n);
      top = mark;
      return result;
    }
    function snake(x, out, name, m, n) {
      const mark = top;
      nn.snake(out, x, weight(name + ".alpha"), weight(name + ".beta"), m, n);
      top = mark;
    }
    function conv(x, name, m, n, channels, width, stride) {
      const rows = m / stride,
        k = width * n,
        out = floats(rows * channels);
      const mark = top,
        w = weight(name + ".weight"),
        b = weight(name + ".bias");
      const step = Math.min(512, Math.floor(2097152 / k));
      const patch = floats(step * k);
      for (let begin = 0; begin < rows; begin += step) {
        const size = Math.min(rows - begin, step);
        nn.windows(x, patch, n, begin, size, width, stride);
        nn.product(patch, w, out + begin * channels * 4, size, channels, k);
      }
      nn.bias(out, b, rows, channels);
      top = mark;
      return out;
    }
    function latents(signal) {
      const start = top;
      let m = Math.ceil(signal.length / hop) * hop,
        n = 128;
      let x = floats(m * n);
      const scratch = top,
        padded = floats(m);
      view(padded, m).fill(0);
      view(padded, m).set(signal);
      nn.stem(padded, weight("a.vae.enc.conv_in.weight"), weight("a.vae.enc.conv_in.bias"), x, m);
      top = scratch;
      for (const [i, stride] of [2, 5, 8, 8].entries()) {
        const block = "a.vae.enc.blk." + i;
        for (const [j, dilation] of [1, 3, 9].entries()) {
          report(0.01 + (i * 3 + j) * 0.018, "Encoding your recording");
          const name = block + ".res." + j,
            mark = top;
          const t = floats(m * n);
          snake(x, t, name + ".snake1", m, n);
          nn.depth(t, weight(name + ".conv1.weight"), weight(name + ".conv1.bias"), m, n, dilation);
          snake(t, t, name + ".snake2", m, n);
          const w = weight(name + ".conv2.weight"),
            b = weight(name + ".conv2.bias");
          const tile = floats(512 * n);
          for (let a = 0; a < m; a += 512) {
            const size = Math.min(512, m - a);
            nn.product(t + a * n * 4, w, tile, size, n, n);
            nn.sum(x + a * n * 4, tile, b, size, n);
          }
          top = mark;
        }
        snake(x, x, block + ".snake", m, n);
        const y = conv(x, block + ".down", m, n, n * 2, stride * 2, stride);
        m /= stride;
        n *= 2;
        x = keep(y, start, m * n);
      }
      const out = conv(x, "a.vae.enc.fc_mu", m, n, 64, 3, 1);
      return { p: keep(out, start, m * 64), count: m / 4 };
    }

    function transformer(x, links, local) {
      const start = top,
        d = local ? 1024 : D,
        width = local ? 4096 : 3072;
      const m = links.length / 5,
        plan = store(Int32Array.from(links));
      const factors = view(weight(local ? "a.gen.rope_factors" : "rope_factors_short.weight"), 64);
      const angles = floats(128 * 128),
        lut = view(angles, 128 * 128);
      for (let i = 0; i < 128; i++)
        for (let j = 0; j < 64; j++) {
          const angle = (i * Math.pow(10000, -j / 64)) / factors[j];
          lut[i * 128 + j] = Math.cos(angle);
          lut[i * 128 + j + 64] = Math.sin(angle);
        }
      const norm = floats(m * d),
        frame = top;
      for (let i = 0; i < (local ? 12 : 14); i++) {
        report(
          local ? 0.23 + 0.009 * i : 0.34 + 0.041 * i,
          local ? "Finding voice features" : "Fitting the voice to English text",
        );
        const prefix = (local ? "a.gen.enc.blk." : "blk.") + i + ".";
        nn.norm(norm, x, weight(prefix + (local ? "ln1" : "attn_norm") + ".weight"), m, d);
        const q = linear(norm, prefix + "attn_q", m, d, 2048);
        const k = linear(norm, prefix + "attn_k", m, d, 256);
        const v = linear(norm, prefix + "attn_v", m, d, 256);
        nn.attend(q, k, v, plan, angles, m, Number(local));
        nn.add(x, linear(q, prefix + (local ? "attn_out" : "attn_output"), m, 2048, d), m * d);
        top = frame;
        nn.norm(norm, x, weight(prefix + (local ? "ln2" : "ffn_norm") + ".weight"), m, d);
        const gate = linear(norm, prefix + "ffn_gate", m, d, width);
        const up = linear(norm, prefix + "ffn_up", m, d, width);
        nn.gate(gate, up, m * width);
        nn.add(x, linear(gate, prefix + "ffn_down", m, width, d), m * d);
        top = frame;
      }
      nn.norm(x, x, weight(local ? "a.gen.enc.post_ln.weight" : "output_norm.weight"), m, d);
      top = start;
    }

    function encode(signal) {
      const start = top,
        { p, count } = latents(signal);
      if (inspect) inspect("lat", view(p, count * 256));
      const x = floats(count * 5 * 1024),
        mark = top;
      const patches = linear(p, "a.gen.enc.in_proj", count * 4, 64, 1024, true);
      const token = view(weight("a.gen.enc.special_token"), 1024);
      const links = [];
      for (let i = 0; i < count; i++) {
        const row = view(x + 4 * i * 5 * 1024, 5 * 1024);
        row.set(token);
        row.set(view(patches + 4 * i * 4 * 1024, 4 * 1024), 1024);
        for (let j = 0; j < 5; j++) links.push(j, 0, 0, 5 * i, 5);
      }
      top = mark;
      transformer(x, links, true);
      for (let i = 1; i < count; i++) bytes.copyWithin(x + i * 4096, x + 5 * i * 4096, x + (5 * i + 1) * 4096);
      const states = linear(x, "a.gen.enc_to_lm", count, 1024, D, true);
      if (inspect) inspect("states", view(states, count * D));
      const bounds = words([103, 104]);
      const prefix = floats((count + 2) * D);
      const data = view(prefix, (count + 2) * D);
      data.set(view(bounds, D));
      data.set(view(states, count * D), D);
      data.set(view(bounds + D * 4, D), (count + 1) * D);
      const packed = reserve((count + 2) * bytesPerRow);
      nn.q4(prefix, packed, (count + 2) * D);
      const embeddings = bytes.slice(packed, packed + (count + 2) * bytesPerRow);
      top = start;
      return embeddings;
    }

    // Compute each prefix only once. In the causal model no token can see
    // a later one. The plan links text rows to the correct shared prefix
    // and the earlier part of their own prompt, never to another prompt.
    function contexts(embeddings) {
      const texts = globalThis.CarCalibration,
        length = embeddings.length / bytesPerRow;
      check(Number.isInteger(length) && length >= 15 && length <= 77, "Invalid recording length.");
      const ids = [1, ...texts.flat()],
        rows = length + ids.length;
      const x = floats(rows * D);
      nn.unpack(store(embeddings), x, length * D, 2);
      if (inspect) inspect("qdeq", view(x, length * D));
      const patches = copy(x + 4 * D, (length - 2) * D);
      view(x + 4 * length * D, ids.length * D).set(view(words(ids), ids.length * D));

      const links = [],
        selected = [];
      for (let i = 0; i < length; i++) links.push(i, 0, 0, 0, i + 1);
      links.push(0, 0, 0, length, 1);
      let start = length + 1;
      texts.forEach((tokens, i) => {
        const plain = i % 6 === 5,
          offset = plain ? length : 0,
          count = plain ? 1 : length;
        selected.push(offset, offset + count - 1);
        for (let j = 0; j < tokens.length; j++) {
          links.push(count + j, offset, count, start, j + 1);
          selected.push(start + j);
        }
        start += tokens.length;
      });
      transformer(x, links, false);
      const t = floats(selected.length * D);
      selected.forEach((idx, i) => view(t + i * D * 4, D).set(view(x + idx * D * 4, D)));
      const h = x + 4 * D;
      if (inspect) {
        inspect("h", view(h, (length - 2) * D));
        inspect("t", view(t, selected.length * D));
      }
      return { h, patches, t, n: length - 2, nt: selected.length };
    }

    function tr(x, m, n) {
      const p = floats(m * n);
      nn.transpose(x, p, m, n);
      return p;
    }
    function solve(A, B, n, r, penalty) {
      const mark = top;
      const ok = nn.solve(A, B, n, r, penalty, reserve(8 * n * n), reserve(8 * n));
      top = mark;
      check(ok, "The voice fit is unstable. Try a clearer recording.");
    }
    // Compute data (I - V' (VV' + lambda I)^-1 V), in place.
    // For lambda = 0 this projects onto the orthogonal complement of V.
    // For text, Woodbury reduces a 2048 x 2048 solve to 545 x 545.
    function project(data, m, V, n, penalty) {
      const mark = top;
      const gram = mm(V, V, n, n, D),
        rhs = mm(data, V, m, n, D);
      solve(gram, rhs, n, m, penalty);
      nn.subtract(data, mm(rhs, tr(V, n, D), m, D, n), m * D);
      top = mark;
    }
    function adapt({ h, patches, t, n, nt }) {
      report(0.92, "Preserving the speech generator");
      const baseW = weight("caramel.original_fusion.weight");
      const code = linear(h, "a.gen.fsq.in", n, D, 512, true);
      nn.fsq(code, n * 512);
      const fx = linear(code, "a.gen.fsq.out", n, 512, D, true);
      nn.subtract(fx, h, n * D);
      const combined = floats(n * 2 * D);
      for (let i = 0; i < n; i++) {
        const row = view(combined + i * 2 * D * 4, 2 * D);
        row.set(view(fx + i * D * 4, D));
        row.set(view(patches + i * D * 4, D), D);
      }
      const delta = mm(combined, baseW, n, D, 2 * D);
      const z = floats(513 * D);
      nn.transpose(weight("a.gen.fsq.out.weight"), z, D, 512);
      view(z + 4 * 512 * D, D).set(view(weight("a.gen.fsq.out.bias"), D));
      const k = floats((n + nt) * D);
      view(k, n * D).set(view(h, n * D));
      view(k + 4 * n * D, nt * D).set(view(t, nt * D));
      project(k, n + nt, z, 513, 0);
      report(0.96, "Calibrating the voice");
      const dual = copy(k, n * D);
      project(dual, n, k + 4 * n * D, nt, 0.03 * nt);
      const gram = mm(dual, k, n, n, D),
        ct = tr(dual, n, D);
      solve(gram, ct, n, D, 1.25);
      const edit = mm(tr(delta, n, D), ct, D, D, n);
      const size = 4 * D * D,
        final = reserve(size);
      check(nn.correct(baseW, edit, final, D), "The voice fit failed. Check the recording.");
      return bytes.slice(final, final + size);
    }
    return function compile(signal) {
      check(
        signal instanceof Float32Array && signal.length >= 32000 && signal.length <= 192000,
        "Use 2–12 seconds of speech.",
      );
      let energy = 0;
      for (const x of signal) {
        check(Number.isFinite(x) && Math.abs(x) <= 4, "The recording is out of range.");
        energy += x * x;
      }
      check(energy / signal.length >= 1e-7, "The recording is too quiet.");
      top = base;
      const embeddings = encode(signal),
        fusion = adapt(contexts(embeddings));
      report(1, "Voice ready");
      return { embeddings, fusion };
    };
  }
  globalThis.CarVoice = compiler;
})();
