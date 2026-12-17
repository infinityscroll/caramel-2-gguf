/** Node 22.18+. Uses only the synthetic reference files in this repository. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { cardProfile, micProfile, PROFILE_BYTES } from './profile.ts';

const root = process.env.CARAMEL_ROOT || fileURLToPath(new URL('../../', import.meta.url));
const file = (name) => readFileSync(new URL(name, import.meta.url));
const sha = (x) => createHash('sha256').update(x).digest('hex');
const wasm = Uint8Array.from(file('world.wasm')).buffer;
const model = Uint8Array.from(file('rows.bin')).buffer;
const hashes = Object.fromEntries(
	file('SHA256SUMS')
		.toString()
		.trim()
		.split('\n')
		.map((row) => row.split(/\s+/).reverse()),
);

function samples(name) {
	const wav = readFileSync(resolve(root, 'voices', name + '.wav'));
	assert.equal(wav.readUInt32LE(24), 16000);
	assert.equal(wav.readUInt16LE(22), 1);
	assert.equal(wav.readUInt16LE(34), 16);
	const p = wav.indexOf('data') + 8;
	return Float32Array.from(
		{ length: wav.readUInt32LE(p - 4) / 2 },
		(_, i) => wav.readInt16LE(p + 2 * i) / 32768,
	);
}

test('model digests and zero WASM imports', () => {
	for (const [name, value] of [
		['world.wasm', wasm],
		['rows.bin', model],
	])
		assert.equal(sha(new Uint8Array(value)), hashes[name]);
	assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), []);
});

test('all 88 values match independently generated PyWORLD profiles', async () => {
	const refs = {
		captain: '28764994bbe7db037b65bb52a5998b93227d3c993bcda1c072ee88385c0e1136',
		ada: 'af93c6e9719f8f34ad5632c02fe4844813f4bfe9a5ec1baeb1c7f0a3b9fed5d3',
	};
	for (const [name, expected] of Object.entries(refs)) {
		const values = await micProfile(samples(name), wasm);
		assert.equal(values.byteLength, PROFILE_BYTES);
		assert.equal(sha(new Uint8Array(values.buffer)), expected);
	}
});

test('recording boundaries, silence and invalid numbers', async () => {
	const ref = samples('captain');
	for (const n of [32000, 192000]) {
		const pcm = Float32Array.from({ length: n }, (_, i) => ref[i % ref.length]);
		const profile = await micProfile(pcm, wasm);
		assert.equal(profile.length, 88);
		assert(profile.every(Number.isFinite));
	}
	for (const n of [31999, 192001, 32000]) await assert.rejects(micProfile(new Float32Array(n), wasm));
	ref[0] = NaN;
	await assert.rejects(micProfile(ref, wasm));
});

test('legacy PNG uses the speaker rows and gives a distinct usable pitch', async () => {
	const { WIDTH, HEIGHT, STRIP, DEPTH, TOP, LEFT, readPrint } = await import(
		pathToFileURL(resolve(root, 'web/card.ts'))
	);
	const png = readFileSync(resolve(root, 'docs/Captain.png'));
	const chunks = {};
	for (let p = 8; p < png.length;) {
		const end = p + 8 + png.readUInt32BE(p);
		chunks[png.toString('ascii', p + 4, p + 8)] = png.subarray(p + 8, end);
		p = end + 4;
	}
	const raw = inflateSync(chunks.IDAT);
	assert.equal(raw.length, HEIGHT * (1 + WIDTH));
	const px = new Uint8ClampedArray(STRIP * DEPTH * 4);
	for (let row = 0; row < DEPTH; row++) {
		const start = (TOP + row) * (WIDTH + 1);
		assert.equal(raw[start], 0);
		for (let x = 0; x < STRIP; x++) {
			const k = 3 * raw[1 + start + LEFT + x],
				idx = 4 * (STRIP * row + x);
			px.set(chunks.PLTE.subarray(k, k + 3), idx);
			px[idx + 3] = 255;
		}
	}
	const card = await readPrint(px);
	const p = cardProfile(card.embeddings, model);
	const a = await micProfile(samples('captain'), wasm);
	const b = await micProfile(samples('ada'), wasm);
	assert.equal(p.byteLength, PROFILE_BYTES);
	assert(p.every(Number.isFinite));
	assert(Math.abs(p[0] - a[0]) < Math.abs(p[0] - b[0]));
	assert((Math.abs(p[0] - a[0]) * 12) / Math.log(2) < 2);
	const bad = card.embeddings.slice();
	bad[1153] = 127;
	assert.throws(() => cardProfile(bad, model));
	assert.throws(() => cardProfile(bad.subarray(1), model));
	assert.throws(() => cardProfile(new Uint8Array(bad.length), model));
	assert.throws(() => cardProfile(card.embeddings, model.slice(0, -1)));
});
