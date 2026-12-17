/** Build the static Privoid story model with Node 22+, without Python or npm. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { BYTES, SHA } from '../../docs/live/story/worker.mjs';
const source =
	'https://huggingface.co/Privoid-ai/Privoid-TinyStories-30M/resolve/06a967f264da1c57015bf1f4e529fad0a7b706d4/';
const local = process.argv[3];
const output = resolve(process.argv[2] ?? '.');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function check(bytes, sha, file) {
	if (hash(bytes) !== sha) throw Error('SHA-256 mismatch for ' + file);
	return bytes;
}
async function read(file, sha) {
	if (local) return check(readFileSync(join(local, file)), sha, file);
	for (let i = 0; ; i++) {
		try {
			const r = await fetch(source + file, { signal: AbortSignal.timeout(900000) });
			if (!r.ok) throw Error('HTTP ' + r.status + ' for ' + file);
			return check(Buffer.from(await r.arrayBuffer()), sha, file);
		} catch (e) {
			if (i === 2) throw e;
			await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
		}
	}
}
// This reader is only for the verified SentencePiece model above. Its first
// 8192 protobuf fields are Piece messages. Normal BPE scores are 259-id,
// so preserving the order preserves the exact priority for every merge.
function vocabulary(buffer) {
	let at = 0;
	function varint() {
		let n = 0,
			shift = 0;
		for (;;) {
			const b = buffer[at++];
			n |= (b & 127) << shift;
			if (b < 128) return n;
			shift += 7;
			if (shift > 28) throw Error('Invalid SentencePiece field.');
		}
	}
	const pieces = [];
	for (let id = 0; id < 8192; id++) {
		if (varint() !== 10) throw Error('Unexpected tokenizer layout.');
		const size = varint(),
			end = at + size;
		if (varint() !== 10) throw Error('Missing token.');
		const n = varint();
		pieces.push(buffer.toString('utf8', at, at + n));
		at += n;
		if (id >= 259 && (varint() !== 21 || buffer.readFloatLE(at) !== 259 - id))
			throw Error('Unexpected merge order.');
		at = end;
	}
	if (pieces[1] !== '<s>' || pieces[2] !== '</s>' || pieces[258] !== '<0xFF>')
		throw Error('Wrong special tokens.');
	return Buffer.from(JSON.stringify(pieces));
}

// Each 64-element group has a little-endian float32 scale. Minimize squared
// quantization error by refining the scale twice, keeping zero exact.
function quantize(weights, bits) {
	const half = 1 << (bits - 1),
		peak = half - 1;
	const out = Buffer.alloc((weights.length / 64) * (4 + bits * 8));
	const code = new Int8Array(64);
	let pos = 0;
	for (let j = 0; j < weights.length; j += 64) {
		let max = 0;
		for (let i = 0; i < 64; i++) max = Math.max(max, Math.abs(weights[j + i]));
		let scale = max / peak || 1;
		for (let step = 0; step < 3; step++) {
			let dot = 0,
				norm = 0;
			for (let i = 0; i < 64; i++) {
				const v = weights[j + i],
					q = Math.min(peak, Math.max(-half, Math.round(v / scale)));
				code[i] = q;
				dot += v * q;
				norm += q * q;
			}
			if (step < 2 && norm > 0) scale = dot / norm;
		}
		out.writeFloatLE(scale, pos);
		pos += 4;
		let buffer = 0,
			used = 0;
		for (let i = 0; i < 64; i++) {
			buffer |= (code[i] + half) << used;
			used += bits;
			if (used >= 8) {
				out[pos++] = buffer & 255;
				buffer >>>= 8;
				used -= 8;
			}
		}
	}
	if (pos !== out.length) throw Error('Invalid matrix length.');
	return out;
}
function build(weights, pieces, kernel, bits) {
	const offset = 8 + Number(weights.readBigUInt64LE(0));
	const tensors = JSON.parse(weights.toString('utf8', 8, offset));
	function tensor(name, shape) {
		const t = tensors['model.' + name + '.weight'];
		if (!t || t.dtype !== 'F32' || String(t.shape) !== String(shape))
			throw Error('Unexpected tensor ' + name);
		const [begin, end] = t.data_offsets;
		return new Float32Array(weights.buffer, weights.byteOffset + offset + begin, (end - begin) / 4);
	}
	const header = Buffer.alloc(16);
	header.write('PS30');
	header[4] = 1;
	header[5] = bits;
	header.writeUInt16LE(kernel.length, 6);
	header.writeUInt32LE(pieces.length, 8);
	const pad = Buffer.alloc((4 - ((kernel.length + pieces.length) % 4)) % 4);
	const parts = [header, kernel, pieces, pad];
	function norm(name) {
		const v = tensor(name, [512]);
		parts.push(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
	}
	function matrix(name, rows, cols) {
		parts.push(quantize(tensor(name, [rows, cols]), bits));
	}
	norm('norm');
	matrix('embed_tokens', 8192, 512);
	for (let i = 0; i < 8; i++) {
		const b = 'layers.' + i + '.';
		norm(b + 'input_layernorm');
		norm(b + 'post_attention_layernorm');
		for (const c of ['q', 'k', 'v', 'o']) matrix(b + 'self_attn.' + c + '_proj', 512, 512);
		for (const c of ['gate', 'up']) matrix(b + 'mlp.' + c + '_proj', 1408, 512);
		matrix(b + 'mlp.down_proj', 512, 1408);
	}
	return Buffer.concat(parts);
}
const kernel = check(
	readFileSync(new URL('./dot.wasm', import.meta.url)),
	'f50e799d6d38eae121b05389f1586a6da82224ed27ac6b92233ef926ae343dc3',
	'dot.wasm',
);
const pieces = vocabulary(
	await read('tokenizer.model', 'feb89bf92c9a61620745cd16aad2a19942e666c6427937e66f889fad64bcf658'),
);
const weights = await read(
	'model.safetensors',
	'863542bff878b8b88b332f0ae010877a6676dc55ff492d3c4f6ea30adbc97c0a',
);
const pack = check(build(weights, pieces, kernel, 6), SHA, 'story.bin');
if (pack.length !== BYTES) throw Error('Unexpected pack length.');
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'story.bin'), pack);
console.log('Packed story.bin', pack.length, hash(pack));
