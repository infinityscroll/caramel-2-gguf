// SPDX-License-Identifier: Apache-2.0
// A standalone browser decoder for Privoid TinyStories 30M. No runtime imports.
// Inputs are plain story prefixes. No chat template or hidden prompt.
export const BYTES = 24401084;
export const SHA = '99426d80587193541b9f84e86adc08175eb25c28765fd7f6be24a408517ed89b';
const D = 512,
	F = 1408,
	H = 64,
	L = 8,
	N = 8192,
	CONTEXT = 512;
const WEIGHTS = N * D + L * (4 * D * D + 3 * D * F);
const utf8 = new TextEncoder();
const decode = new TextDecoder('utf8', { fatal: true });
const floats = (n) => new Float32Array(n);

export function tokenizer(pieces) {
	const ranks = new Map(pieces.map((p, i) => [p, i]));
	function encode(text) {
		if (typeof text !== 'string' || !text.trim())
			throw Error('Start the story with a few English words.');
		if (text.length > 2048) throw Error('Use a shorter story opening.');
		// Identity normalization, a dummy space prefix and the original whitespace.
		const symbols = [...('▁' + text.replaceAll(' ', '▁'))];
		while (symbols.length > 1) {
			let best = N,
				at = -1;
			for (let i = 0; i + 1 < symbols.length; i++) {
				const rank = ranks.get(symbols[i] + symbols[i + 1]);
				if (rank >= 259 && rank < best) {
					best = rank;
					at = i;
				}
			}
			if (at < 0) break;
			symbols.splice(at, 2, pieces[best]);
		}
		const ids = [1];
		for (const s of symbols) {
			const id = ranks.get(s);
			if (id >= 259) ids.push(id);
			else for (const b of utf8.encode(s)) ids.push(b + 3);
		}
		return ids;
	}
	function piece(id) {
		if (id >= 259) return pieces[id].replaceAll('▁', ' ');
		if (id >= 3 && id < 131) return String.fromCharCode(id - 3);
		return '';
	}
	return { encode, piece };
}

function rms(output, input, gain) {
	let ss = 0;
	for (let i = 0; i < D; i++) ss += input[i] * input[i];
	const inv = 1 / Math.sqrt(ss / D + 1e-5);
	for (let i = 0; i < D; i++) output[i] = input[i] * gain[i] * inv;
}
function rotate(x, cos, sin) {
	// Hugging Face Llama stores the real and imaginary halves separately.
	for (let head = 0; head < D; head += H) {
		for (let j = 0; j < H / 2; j++) {
			const i = head + j,
				u = x[i],
				v = x[i + H / 2];
			x[i] = u * cos[j] - v * sin[j];
			x[i + H / 2] = u * sin[j] + v * cos[j];
		}
	}
}
function attend(out, q, keys, values, scores, pos) {
	for (let start = 0; start < D; start += H) {
		let peak = -Infinity;
		for (let t = 0; t <= pos; t++) {
			let score = 0;
			const base = t * D;
			for (let i = start; i < start + H; i++) score += q[i] * keys[base + i];
			score /= 8;
			scores[t] = score;
			peak = Math.max(peak, score);
		}
		out.fill(0, start, start + H);
		let total = 0;
		for (let t = 0; t <= pos; t++) {
			const weight = Math.exp(scores[t] - peak);
			total += weight;
			const base = t * D;
			for (let i = start; i < start + H; i++) out[i] += weight * values[base + i];
		}
		for (let i = start; i < start + H; i++) out[i] /= total;
	}
}

// Keep just the 40 best candidates, then sample a nucleus. The 8k vocabulary
// covers the English corpus. Exclude byte escape tokens except line breaks so
// every delta is one complete UTF-8 string.
function sample(logits, ids, random, temperature = 0.75) {
	if (!temperature) {
		let best = 0;
		for (let i = 1; i < N; i++) if (logits[i] > logits[best]) best = i;
		return best;
	}
	const count = 40,
		top = new Int32Array(count),
		scores = floats(count).fill(-Infinity);
	// Prevent a tiny model from getting stuck on the same four-token loop.
	const end = ids.length - 3;
	if (end >= 0)
		for (let j = 0; j < end; j++) {
			if (ids[j] === ids[end] && ids[j + 1] === ids[end + 1] && ids[j + 2] === ids[end + 2])
				logits[ids[j + 3]] -= 2;
		}
	for (let i = 2; i < N; i++) {
		if (i >= 3 && i < 259 && i !== 13) continue;
		const score = logits[i];
		if (score <= scores[count - 1]) continue;
		let j = count - 1;
		while (j > 0 && score > scores[j - 1]) {
			scores[j] = scores[j - 1];
			top[j] = top[j - 1];
			j--;
		}
		scores[j] = score;
		top[j] = i;
	}
	const base = scores[0];
	if (!Number.isFinite(base)) throw Error('The story model produced an invalid prediction.');
	let mass = 0;
	for (let j = 0; j < count; j++) {
		scores[j] = Math.exp((scores[j] - base) / temperature);
		mass += scores[j];
	}
	let sum = 0;
	for (const score of scores) {
		sum += score;
		if (sum >= 0.93 * mass) break;
	}
	let r = random() * sum;
	for (let j = 0; j < count; j++) {
		r -= scores[j];
		if (r <= 0) return top[j];
	}
	return top[0];
}

async function decoder(bytes) {
	const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	const bits = bytes[5],
		kernelEnd = 16 + header.getUint16(6, true),
		vocabEnd = kernelEnd + header.getUint32(8, true);
	if (decode.decode(bytes.subarray(0, 4)) !== 'PS30' || bytes[4] !== 1 || ![4, 6].includes(bits))
		throw Error('Unknown story format.');
	const pieces = JSON.parse(decode.decode(bytes.subarray(kernelEnd, vocabEnd)));
	const tokens = tokenizer(pieces);
	const { instance } = await WebAssembly.instantiate(bytes.subarray(16, kernelEnd));
	const { memory, matvec, __heap_base } = instance.exports;
	const input = Number(__heap_base),
		output = input + F * 4;
	let ptr = output + N * 4;
	const end = ptr + WEIGHTS + WEIGHTS / 16;
	memory.grow(Math.ceil(end / 65536) - memory.buffer.byteLength / 65536);
	const packed = new Int8Array(memory.buffer),
		scales = new Float32Array(memory.buffer);
	const scratchIn = new Float32Array(memory.buffer, input, F);
	const scratchOut = new Float32Array(memory.buffer, output, N);
	let offset = (vocabEnd + 3) & ~3;
	const norm = () => {
		const a = new Float32Array(D);
		for (let i = 0; i < D; i++, offset += 4) a[i] = header.getFloat32(offset, true);
		return a;
	};
	const mask = (1 << bits) - 1,
		zero = (mask + 1) / 2;
	function matrix(rows, cols) {
		const start = ptr,
			total = rows * cols;
		let scale = (ptr + total) / 4;
		for (let i = 0; i < total; i += 64) {
			scales[scale++] = header.getFloat32(offset, true);
			offset += 4;
			let accumulator = 0,
				used = 0;
			for (let k = 0; k < 64; k++) {
				if (used < bits) {
					accumulator |= bytes[offset++] << used;
					used += 8;
				}
				packed[ptr++] = (accumulator & mask) - zero;
				accumulator >>>= bits;
				used -= bits;
			}
		}
		ptr = scale * 4;
		return { start, cols, rows };
	}
	function multiply(y, m, x) {
		scratchIn.set(x);
		matvec(output, input, m.start, m.cols, m.rows);
		y.set(scratchOut.subarray(0, m.rows));
	}
	const gain = norm(),
		embedding = matrix(N, D);
	const layers = Array.from({ length: L }, () => ({
		att: norm(),
		ffn: norm(),
		q: matrix(D, D),
		k: matrix(D, D),
		v: matrix(D, D),
		o: matrix(D, D),
		gate: matrix(F, D),
		up: matrix(F, D),
		down: matrix(D, F),
		keys: floats(CONTEXT * D),
		values: floats(CONTEXT * D),
	}));
	if (offset !== bytes.length || ptr !== end || pieces.length !== N)
		throw Error('Invalid story data layout.');
	const x = floats(D),
		v = floats(D),
		h = floats(D),
		q = floats(D),
		k = floats(D),
		scores = floats(CONTEXT);
	const gate = floats(F),
		up = floats(F),
		cos = floats(H / 2),
		sin = floats(H / 2),
		logits = floats(N);
	function step(id, pos, wantLogits = true) {
		const row = embedding.start + id * D;
		const scale = (embedding.start + N * D) / 4 + id * (D / 64);
		for (let i = 0; i < D; i++) x[i] = packed[row + i] * scales[scale + (i >> 6)];
		for (let j = 0; j < H / 2; j++) {
			const angle = pos / Math.pow(10000, (2 * j) / H);
			sin[j] = Math.sin(angle);
			cos[j] = Math.cos(angle);
		}
		for (const layer of layers) {
			rms(h, x, layer.att);
			multiply(q, layer.q, h);
			multiply(k, layer.k, h);
			multiply(v, layer.v, h);
			rotate(q, cos, sin);
			rotate(k, cos, sin);
			layer.keys.set(k, pos * D);
			layer.values.set(v, pos * D);
			attend(h, q, layer.keys, layer.values, scores, pos);
			multiply(v, layer.o, h);
			for (let i = 0; i < D; i++) x[i] += v[i];
			rms(h, x, layer.ffn);
			multiply(gate, layer.gate, h);
			multiply(up, layer.up, h);
			for (let i = 0; i < F; i++) gate[i] = (gate[i] * up[i]) / (1 + Math.exp(-gate[i]));
			multiply(h, layer.down, gate);
			for (let i = 0; i < D; i++) x[i] += h[i];
		}
		if (wantLogits) {
			rms(h, x, gain);
			multiply(logits, embedding, h);
		}
		return logits;
	}
	function* generate({ prompt, seed = 123, max = 80 }) {
		if (!Number.isInteger(max) || max < 1 || max > CONTEXT || !Number.isInteger(seed))
			throw Error('Use an integer seed and a token limit from 1 to 512.');
		const ids = tokens.encode(prompt);
		if (ids.length >= CONTEXT)
			throw Error('Use a shorter opening. The model has 512 tokens of context.');
		let state = seed | 0 || 0x6d2b79f5;
		function random() {
			state ^= state << 13;
			state ^= state >>> 17;
			state ^= state << 5;
			return (state >>> 0) / 4294967296;
		}
		const limit = Math.min(max, CONTEXT - ids.length);
		for (let i = 0; i < ids.length - 1; i++) step(ids[i], i, false);
		for (let n = 0; n < limit; n++) {
			const logits = step(ids.at(-1), ids.length - 1);
			const id = sample(logits, ids, random);
			if (id === 2) break;
			ids.push(id);
			const piece = tokens.piece(id);
			yield piece;
			if (n + 1 >= limit * 0.8 && /[.!?]["']?$/.test(piece)) break;
		}
	}
	function write(data, emit) {
		for (const piece of generate(data)) emit(piece);
	}
	return { write, generate, step, tokens };
}

// Authenticate the whole pack, including the 1 KB dot-product kernel, before
// instantiating WASM. No code or asset URL comes from the writer's prompt.
export async function openStory(bytes) {
	if (bytes.length !== BYTES) throw Error('Wrong story pack size.');
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
	if (hex !== SHA) throw Error('The story download failed the SHA-256 check.');
	return decoder(bytes);
}

async function download(progress) {
	const url = new URL('./story.bin', import.meta.url);
	const key = new URL(url);
	key.searchParams.set('sha256', SHA);
	progress(0);
	let cache;
	try {
		cache = await caches.open('caramel-live-story-v1');
		const cached = await cache.match(key);
		if (cached) {
			const model = await openStory(new Uint8Array(await cached.arrayBuffer()));
			progress(BYTES);
			return model;
		}
	} catch {
		// A corrupt entry or disabled storage must not block a fresh download.
		await cache?.delete(key).catch(() => {});
	}
	const response = await fetch(url, {
		mode: 'same-origin',
		cache: 'no-store',
		credentials: 'omit',
		redirect: 'error',
		referrerPolicy: 'no-referrer',
	});
	if (!response.ok || !response.body)
		throw Error('Story download failed (HTTP ' + response.status + ').');
	const reader = response.body.getReader(),
		data = new Uint8Array(BYTES);
	let loaded = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			if (loaded + value.length > data.length) throw Error('The story download is too large.');
			data.set(value, loaded);
			loaded += value.length;
			progress(loaded);
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	if (loaded !== BYTES) throw Error('The story download was interrupted. Retry to continue.');
	const model = await openStory(data);
	if (cache && !/no-store/i.test(response.headers.get('Cache-Control') || ''))
		await cache.put(key, new Response(data)).catch(() => {});
	return model;
}

if (
	typeof self !== 'undefined' &&
	typeof self.postMessage === 'function' &&
	typeof document === 'undefined'
) {
	let model, loading, stream;
	// Pull one sentence at a time while retaining the decoder state.
	// The voice requests more text only when its playback queue has room.
	function advance() {
		if (!stream) throw Error('Start a story first.');
		let sentence = '';
		for (;;) {
			const token = stream.next();
			if (token.done) {
				stream = null;
				self.postMessage({ type: 'done' });
				return;
			}
			sentence += token.value;
			self.postMessage({ type: 'delta', text: token.value });
			if (/[a-z0-9]/i.test(sentence) && /[.?!]["'”]?$/.test(sentence)) {
				self.postMessage({ type: 'boundary' });
				return;
			}
		}
	}
	self.onmessage = async ({ data }) => {
		try {
			if (data.kind === 'load') {
				if (!model) {
					loading ??= download((loaded) => self.postMessage({ type: 'progress', loaded, total: BYTES }));
					try {
						model = await loading;
					} finally {
						loading = undefined;
					}
				}
				self.postMessage({ type: 'ready' });
			} else if (data.kind === 'start') {
				if (!model) throw Error('Load the story model first.');
				stream = model.generate(data);
				advance();
			} else if (data.kind === 'next') {
				advance();
			} else if (data.kind === 'write') {
				if (!model) throw Error('Load the story model first.');
				model.write(data, (text) => self.postMessage({ type: 'delta', text }));
				self.postMessage({ type: 'done' });
			} else throw Error('Unknown story command.');
		} catch (e) {
			self.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
		}
	};
}
