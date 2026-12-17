/** Generate the same-origin gzip assets. Node >= 22, no package dependencies. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const model =
	'https://huggingface.co/KittenML/kitten-tts-2-nano/resolve/0843ae614780b04e4260c91b601e374c4b81250d/';
const ort = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const voices = [
	'eleanor',
	'martha',
	'serena',
	'iris',
	'grace',
	'edith',
	'otis',
	'vincent',
	'max',
	'danny',
];
const target = process.argv[2];
const source = process.argv[3];
if (!target) throw Error('Usage: node pack.mjs OUTPUT_DIRECTORY [LOCAL_SOURCES]');
const out = resolve(target);
mkdirSync(out, { recursive: true });
const local = (name) => readFileSync(new URL(name, import.meta.url));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function verify(bytes, hash, name) {
	if (digest(bytes) !== hash) throw Error('SHA-256 mismatch for ' + name);
	return bytes;
}
async function read(url, hash) {
	const file = basename(url);
	if (source) return verify(readFileSync(join(source, file)), hash, file);
	for (let i = 0; ; i++) {
		try {
			const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
			if (!response.ok) throw Error('HTTP ' + response.status + ' loading ' + file);
			return verify(Buffer.from(await response.arrayBuffer()), hash, file);
		} catch (error) {
			if (i === 2) throw error;
			await new Promise((done) => setTimeout(done, 1000 * (i + 1)));
		}
	}
}
const files = {};
function save(name, bytes) {
	const gzip = gzipSync(bytes, { level: 6 });
	const path = name + '.bin';
	files[path] = { size: bytes.length, hash: digest(bytes), packed: gzip.length };
	writeFileSync(join(out, path), gzip);
}
// These sources are shipped verbatim with the worker. Authenticate them too.
for (const [name, hash] of Object.entries({
	'ort.wasm.bundle.min.mjs': '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd',
	'vocab.json': 'f96ba7baac25095152c28d9d23bca33685cd7411aad802f9fb1c9a3d2b06d046',
	'KITTEN.md': '381c3c1a52b5737b8255620c90b515617fb9199736ba5226718522cd19fe8872',
	'LICENSE.ort': '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
	'ThirdPartyNotices.txt': '143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3',
}))
	verify(local(name), hash, name);
save(
	'english',
	await read(
		model + 'kitten_tts_2_nano_en_int4.onnx',
		'f6a5c905c0cdc079c224dd569e934dd7aa1a3fd10b045624b34d3128779c21c2',
	),
);
save(
	'runtime',
	await read(
		ort + 'ort-wasm-simd-threaded.wasm',
		'4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
	),
);
save(
	'dictionary',
	await read(
		model + 'g2p/cmu_misaki_us.json',
		'ae564e1a76df3501058a5ec99d135d016759c9475042fb6c3811374daee1ef04',
	),
);
const npz = await read(
	model + 'voices_en.npz',
	'8dd673489b0130f23dd32d8c8b7cd49cf454cad029eaa6f0cd8c0f386c374e3e',
);
// This pinned NPZ contains ten uncompressed .npy records in this exact order.
// Only parse this verified input. No general archive or pickle reader needed.
let pos = 0;
for (const voice of voices) {
	const n = npz.readUInt16LE(pos + 26);
	const header = pos + 30 + n + npz.readUInt16LE(pos + 28);
	if (
		npz.readUInt32LE(pos) !== 0x04034b50 ||
		npz.readUInt16LE(pos + 8) !== 0 ||
		npz.toString('ascii', pos + 30, pos + 30 + n) !== voice + '.npy'
	)
		throw Error('Unexpected ZIP entry ' + voice);
	const start = header + 10 + npz.readUInt16LE(header + 8);
	const info = npz.toString('ascii', header + 10, start);
	if (
		!info.includes("'descr': '<f4'") ||
		!info.includes("'shape': (510, 256)") ||
		!info.includes("'fortran_order': False")
	)
		throw Error('Unexpected NPY header');
	pos = start + 510 * 256 * 4;
	save(voice, npz.subarray(start, pos));
}
const manifest = { voices, files };
if (process.env.UPDATE_NATURAL_MANIFEST === '1')
	writeFileSync(new URL('manifest.json', import.meta.url), JSON.stringify(manifest, null, '\t') + '\n');
const expected = JSON.parse(local('manifest.json'));
// Deflate bytes can vary across Node/zlib versions. Trust only the digest and
// exact length of the decompressed data, not its estimated compressed length.
for (const [name, file] of Object.entries(files))
	if (expected.files[name]?.hash !== file.hash || expected.files[name]?.size !== file.size)
		throw Error('Unexpected output for ' + name);
const notices = [
	'NOTICE',
	'KITTEN.md',
	'LICENSE',
	'LICENSE.cmudict',
	'LICENSE.ort',
	'ThirdPartyNotices.txt',
];
writeFileSync(
	join(out, 'NOTICES.txt'),
	notices.map((name) => name + '\n\n' + local(name).toString().trimEnd()).join('\n\n') + '\n',
);
console.log(
	'Natural voices packed',
	Object.keys(files).length,
	'parts,',
	Object.values(files).reduce((s, f) => s + f.packed, 0),
	'bytes.',
);
