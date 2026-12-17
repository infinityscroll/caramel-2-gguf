import { test } from 'node:test';
import { inflateSync, crc32 } from 'node:zlib';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const compilation = await build({
	stdin: {
		contents:
			"export * from './gpu/weights';export * from './text';export {wav} from './common';export * from './card';export {png} from './print';",
		resolveDir: fileURLToPath(new URL('.', import.meta.url)),
		loader: 'ts',
	},
	bundle: true,
	write: false,
	platform: 'node',
	format: 'esm',
});
const {
	packed,
	embed,
	floats,
	voices,
	tokenizer,
	wav,
	print,
	readPrint,
	colors,
	STRIP,
	DEPTH,
	WIDTH,
	HEIGHT,
	LEFT,
	TOP,
	png,
} = await import(
	'data:text/javascript;base64,' + Buffer.from(compilation.outputFiles[0].contents).toString('base64')
);

function blocks(rows = 1, wide = false, name = 'ffn_gate.weight') {
	const width = wide ? 34 : 18;
	const bytes = new Uint8Array(rows * width);
	for (let n = 0; n < rows; n++) {
		const p = width * n;
		bytes[p + 1] = n % 2 ? 0xc0 : 0x3c;
		for (let j = 0; j < width - 2; j++) bytes[p + 2 + j] = wide ? n - j : j | ((15 - j) << 4);
	}
	return { name, bytes, type: wide ? 8 : 2, shape: [rows, 32] };
}
test('GGML Q4_0 nibbles become adjacent signed pairs with the original FP16 scales', () => {
	const { out, scales, N, K, wide } = packed([blocks(2)]);
	assert.deepEqual({ N, K, wide }, { N: 2, K: 32, wide: false });
	assert.deepEqual(Array.from(scales), [1, -2]);
	const signed = (n) => (n & 15) - (n & 8 ? 16 : 0);
	const codes = Array.from(out, (b) => [signed(b), signed(b >> 4)]).flat();
	assert.deepEqual(
		codes.slice(0, 16),
		Array.from({ length: 16 }, (_, i) => i - 8),
	);
	assert.deepEqual(
		codes.slice(16, 32),
		Array.from({ length: 16 }, (_, i) => 7 - i),
	);
	assert.deepEqual(codes.slice(0, 32), codes.slice(32, 64));
});
test('Fused QKV widens Q4 exactly and leaves Q8 values intact', () => {
	const { out, scales, wide } = packed([blocks(), blocks(2, true)]);
	assert.equal(wide, true);
	const values = new Int8Array(out.buffer);
	assert.equal(values[0], -8);
	assert.equal(values[15], 7);
	assert.equal(values[16], 7);
	assert.equal(values[31], -8);
	assert.equal(values[63], -31);
	assert.equal(values[64], 1);
	assert.deepEqual(Array.from(scales), [1, 1, -2]);
});
test('Undo the interleaved backbone rotation on Q and K only', () => {
	const weights = [...['q', 'k', 'v'].map((x) => blocks(256, true, 'blk.0.attn_' + x + '.weight'))];
	const { out } = packed(weights, true);
	for (let i = 0; i < 256; i++) {
		const expected = (i >= 128 ? 128 : 0) + (i % 64) * 2 + Math.floor((i % 128) / 64);
		assert.equal(out[i * 32], expected);
		assert.equal(out[(i + 256) * 32], expected);
		assert.equal(out[(i + 512) * 32], i);
	}
});
test('Speaker table rows are dequantized without touching other rows', () => {
	const b = blocks(128).bytes;
	b[64 * 18 + 2] = 0xff;
	const out = embed([1, 0], b);
	assert.equal(out[0], 7);
	assert.equal(out[2048], -8);
	assert.equal(out[32], 16);
	assert.throws(() => embed([-1], b));
	assert.throws(() => embed([2], b));
});
test('The 48 kHz decoder accepts positive, negative and subnormal half values', () => {
	const bytes = new Uint8Array(new Uint16Array([0, 1, 0x3c00, 0xc000, 0x7bff]).buffer);
	assert.deepEqual(Array.from(floats({ type: 1, bytes })), [0, 2 ** -24, 1, -2, 65504]);
	assert.throws(() => packed([blocks(), { ...blocks(), type: 1 }]));
});
function textFixture(groups) {
	const spellings = ['a', '▁', '▁a', 'b', 'ab', '▁ab'];
	const pack = (s) => {
		const len = Buffer.alloc(8);
		len.writeUInt32LE(Buffer.byteLength(s));
		return Buffer.concat([len, Buffer.from(s)]);
	};
	const names = Buffer.concat([...spellings.map(pack), Buffer.alloc(8 * (73448 - spellings.length))]);
	const suffix = groups.flatMap(([name, n]) =>
		Array.from({ length: n }, (_, i) => pack('<|caramel_' + name + '_' + i + '|>')),
	);
	const raw = Buffer.concat([names, ...suffix]);
	const ranks = new Float32Array(73448).fill(-1e9);
	ranks[2] = -1;
	ranks[4] = -3;
	ranks[5] = -6;
	return {
		tensors: new Map([['token_embd.weight', { shape: [73448 + suffix.length, 2048] }]]),
		fields: new Map([
			['tokenizer.ggml.tokens', { raw, prefix: raw.subarray(0, names.length) }],
			['tokenizer.ggml.scores', { prefix: new Uint8Array(ranks.buffer) }],
		]),
	};
}
test('Token offsets support underscores, multiple voices, no extra BOS and the audio start marker', () => {
	const g = textFixture([
		['ada', 17],
		['pilot_2', 26],
	]);
	const list = voices(g);
	assert.deepEqual(list, [
		{ name: 'ada', start: 73448, count: 17 },
		{ name: 'pilot_2', start: 73465, count: 26 },
	]);
	const encode = tokenizer(g);
	assert.deepEqual(encode('  ab   a   ', list[1]).ids, [
		...Array.from({ length: 26 }, (_, i) => 73465 + i),
		5,
		2,
		101,
	]);
	assert.throws(() => encode(' ', list[0]));
	assert.throws(() => encode('a'.repeat(401), list[1]));
});
test('Malformed speaker lists are rejected', () => {
	for (const name of ['<x>', 'BAD', 'a b']) assert.throws(() => voices(textFixture([[name, 26]])));
	assert.throws(() => voices(textFixture([['ada', 5]])));
});
test('Output is a little-endian PCM16 mono WAV with clipped peaks', async () => {
	const blob = wav(new Float32Array([1.2, -2, 0.25]));
	const bytes = Buffer.from(await blob.arrayBuffer());
	assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
	assert.equal(bytes.readUInt32LE(24), 48000);
	assert.equal(bytes.readUInt16LE(22), 1);
	assert.equal(bytes.readUInt16LE(34), 16);
	assert.equal(bytes.readUInt32LE(40), 6);
	assert.equal(bytes.readInt16LE(44), 32767);
	assert.equal(bytes.readInt16LE(46), -32767);
	assert.equal(bytes.readInt16LE(48), 8192);
});

test('Full GGUF restores the Q8_0 voice projection including signed values', () => {
	const values = floats(blocks(2, true));
	assert.equal(values.length, 64);
	assert.equal(values[31], -31);
	assert.equal(values[32], -2);
	assert.equal(values[63], 60);
	assert.throws(() => floats({ ...blocks(1, true), bytes: new Uint8Array(33) }));
});

function synthetic(rows) {
	const b = new Uint8Array(rows * 1152);
	for (let i = 0; i < b.length; i += 18) {
		b[i + 1] = 0x30;
		for (let k = 2; k < 18; k++) b[i + k] = (i + k + (i >> 10) * 7) & 255;
	}
	return { name: 'custom_2', embeddings: b };
}
function rgba(indices) {
	const pixels = new Uint8ClampedArray(STRIP * DEPTH * 4);
	for (let i = 0; i < indices.length; i++) {
		pixels.set(colors[indices[i]], i * 4);
		pixels[i * 4 + 3] = 255;
	}
	return pixels;
}
test('The image is the speaker, for every valid recording length', async () => {
	for (let n = 15; n <= 77; n++) {
		const original = synthetic(n);
		const { indices } = await print(original);
		assert.deepEqual(await readPrint(rgba(indices)), original);
	}
});
test('Cards reject invalid names, lengths, extreme scales and a damaged pixel', async () => {
	for (const n of [14, 78]) await assert.rejects(() => print(synthetic(n)));
	for (const name of ['', 'reference', 'sage', 'a.b', 'X', '</script>', 'a'.repeat(25)])
		await assert.rejects(() => print({ ...synthetic(15), name }));
	for (const high of [0xff, 0x7c, 0x51]) {
		const v = synthetic(35);
		v.embeddings[19] = high;
		await assert.rejects(() => print(v));
	}
	const { indices } = await print(synthetic(33));
	const changed = rgba(indices);
	changed.set(colors[indices[14] ^ 1], 4 * 14); // A legal color with the wrong data.
	await assert.rejects(() => readPrint(changed));
	await assert.rejects(() => readPrint(new Uint8ClampedArray(0)));
});
test('Original PNG has only image chunks and the speaker can be read from raw pixels', async () => {
	const original = synthetic(33),
		{ indices } = await print(original);
	const data = await png(new Uint8ClampedArray(WIDTH * HEIGHT * 4), indices);
	const b = Buffer.from(await data.arrayBuffer());
	assert.equal(b.toString('hex', 0, 8), '89504e470d0a1a0a');
	let p = 8;
	const chunks = [];
	while (p < b.length) {
		const end = p + 8 + b.readUInt32BE(p),
			name = b.toString('ascii', p + 4, p + 8);
		assert.equal(crc32(b.subarray(p + 4, end)), b.readUInt32BE(end));
		chunks.push([name, b.subarray(p + 8, end)]);
		p = end + 4;
	}
	assert.equal(p, b.length);
	assert.deepEqual(
		chunks.map(([k]) => k),
		['IHDR', 'PLTE', 'IDAT', 'IEND'],
	);
	const palette = chunks[1][1],
		raw = inflateSync(chunks[2][1]);
	assert.equal(raw.length, HEIGHT * (1 + WIDTH));
	const px = new Uint8ClampedArray(STRIP * DEPTH * 4);
	for (let y = 0; y < DEPTH; y++) {
		const start = (TOP + y) * (WIDTH + 1);
		assert.equal(raw[start], 0);
		for (let x = 0; x < STRIP; x++) {
			const k = 3 * raw[1 + start + LEFT + x],
				idx = (STRIP * y + x) * 4;
			px.set(palette.subarray(k, k + 3), idx);
			px[idx + 3] = 255;
		}
	}
	assert.deepEqual(await readPrint(px), original);
});
