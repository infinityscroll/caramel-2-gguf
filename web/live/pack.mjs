/** Build pinned, same-origin downloads from the v0.2 Caramel Q4_0 release.
 * Run before bundling worker.ts. No model conversion or quantization needed.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, constants } from 'node:zlib';
import '../../builder/gguf.js';

const [source, out] = process.argv.slice(2);
if (!out) throw Error('Usage: node web/live/pack.mjs <gguf-directory> <site/model>');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function open(name, digest) {
	const data = readFileSync(join(source, name));
	if (sha(data) !== digest) throw Error('Expected the unmodified v0.2 release of ' + name);
	return globalThis.CarG.parse(data);
}
const main = open(
	'caramel-2-Q4_0.gguf',
	'7062ce938e8fd2f60ec81f16a7d88e0fe399a4328887bce99fbfdd499bf46809',
);
const audio = open(
	'mmproj-caramel-2-Q4_0.gguf',
	'4c12edde3008d8fd76e240c0f008d5ca5cec4ed8f4bf87628a71e04370a6be67',
);

// Keep every Latin-script BPE merge, byte fallback token, punctuation, and
// the original 101 audio-start ID. Everyone gets the same set of files.
// Renumber scores and Q4 rows in lockstep, preserving every retained value.
const names = 'tokenizer.ggml.tokens',
	scores = 'tokenizer.ggml.scores';
const original = main.fields.get(names).prefix;
const ranks = main.fields.get(scores).prefix;
const table = main.tensors.get('token_embd.weight');
const bounds = { ...table, shape: [105, 2048], bytes: table.bytes.subarray(0, 105 * 1152) };
const rows = [],
	tokens = [],
	priorities = [];
for (let id = 0, p = 0; id < 73448; id++) {
	const start = p;
	p += 8 + original.readUInt32LE(p);
	const s = original.toString('utf8', start + 8, p);
	if (
		id > 101 &&
		(s.startsWith('<reserved_') || /[^\u0000-\u024f\u0300-\u036f\u2000-\u206f\u20a0-\u20cf▁]/u.test(s))
	)
		continue;
	tokens.push(original.subarray(start, p));
	priorities.push(ranks.subarray(id * 4, id * 4 + 4));
	rows.push(table.bytes.subarray(id * 1152, (id + 1) * 1152));
}
// text.ts consumes 73448 length-prefixed names. Empty slots never match.
tokens.push(Buffer.alloc(8 * (73448 - rows.length)));
table.shape[0] = rows.length;
table.bytes = Buffer.concat(rows);

// Recording and playback share the patch encoder. Keep its files byte
// identical for both paths, regardless of which feature the user tries first.
const renderer = [
	{ name: names, bytes: Buffer.concat(tokens) },
	{ name: scores, bytes: Buffer.concat(priorities) },
	...main.tensors.values(),
];
const shared = [],
	encoder = [bounds];
for (const t of audio.tensors.values()) {
	const n = t.name;
	if (n.startsWith('a.gen.enc.') || n.startsWith('a.gen.enc_to_lm.')) shared.push(t);
	else if (n.startsWith('a.vae.enc.') || n === 'a.gen.rope_factors') encoder.push(t);
	else if (
		n === 'caramel.original_fusion.weight' ||
		(n.startsWith('a.gen.') && n !== 'a.gen.fusion.weight')
	)
		renderer.push(t);
}

mkdirSync(out, { recursive: true });
function pack(entries) {
	const index = [],
		payload = [];
	let size = 0;
	function append({ name, type, shape, bytes }) {
		const padding = -size & 3;
		payload.push({ bytes: Buffer.alloc(padding) }, { bytes, type });
		size += padding;
		index.push({ name, type, shape, offset: size, size: bytes.length });
		size += bytes.length;
	}
	for (const t of entries) append(t);

	// Group equal byte positions of each GGML block before gzip. The lower
	// entropy of half-precision exponents helps even on already-quantized data.
	const part = Buffer.alloc(24 * 1024 * 1024);
	const parts = [];
	let used = 0;

	function flush() {
		const bytes = gzipSync(part.subarray(0, used), { level: 1, strategy: constants.Z_HUFFMAN_ONLY });
		// Keep the gzip OS field identical to the published Linux build on
		// every host. A single platform byte would invalidate every cache key.
		bytes[9] = 3;
		const hash = sha(bytes);
		writeFileSync(join(out, hash + '.bin'), bytes);
		parts.push({ hash, size: bytes.length, raw: used });
		used = 0;
	}
	function write(bytes) {
		for (let pos = 0; pos < bytes.length;) {
			const n = bytes.copy(part, used, pos);
			used += n;
			pos += n;
			if (used === part.length) flush();
		}
	}
	const header = Buffer.from(JSON.stringify(index));
	const start = (header.length + 3) & ~3;
	write(header);
	write(Buffer.alloc(start - header.length, 32));
	for (const { bytes, type } of payload) {
		if (type === undefined) {
			write(bytes);
			continue;
		}
		const width = { 0: 4, 1: 2, 2: 18, 8: 34 }[type];
		const planes = Buffer.allocUnsafe(bytes.length);
		let q = 0;
		for (let k = 0; k < width; k++) for (let j = k; j < bytes.length; j += width) planes[q++] = bytes[j];
		write(planes);
	}
	if (used) flush();
	const total = parts.reduce((sum, x) => sum + x.size, 0);

	return { start, raw: size + start, total, parts };
}
const manifest = { renderer: pack(renderer), shared: pack(shared), encoder: pack(encoder) };
writeFileSync(
	new URL('./model.generated.json', import.meta.url),
	JSON.stringify(manifest, null, 2) + '\n',
);
for (const [key, group] of Object.entries(manifest))
	console.log(key, group.parts.length, 'files,', group.total, 'transfer bytes');
