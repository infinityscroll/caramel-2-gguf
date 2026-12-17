import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const base = fileURLToPath(new URL('../', import.meta.url));
const target = resolve(process.argv[2] || join(base, '../docs'));
const local = (path) => readFileSync(join(base, path), 'utf8');
const wasm = local('../builder/inference.js');
const fitting = 'const embeddings = encode(signal),\n        fusion = adapt(contexts(embeddings));';
if (!wasm.includes(fitting) || !wasm.includes('return { embeddings, fusion };'))
	throw Error('Review the speaker compiler before bundling.');
// In WebGPU the generator uses audio rows directly. The desktop GGUF needs
// fusion adaptation, while PNG creation can stop immediately after encoding.
const encodeOnly = wasm
	.replace(fitting, 'const embeddings = encode(signal);')
	.replace('return { embeddings, fusion };', 'return { embeddings };');
const mic = local('recorder.ts').replace(
	'__CAPTAIN__',
	readFileSync(join(base, '../voices/captain.wav'), 'base64'),
);
const variants = {
	name: 'studio',
	setup(b) {
		b.onLoad({ filter: /\/pocket\/transfer\.js$/ }, () => ({
			contents: local('pocket/transfer.js') + '\nexport {VoiceTransfer}',
			loader: 'js',
		}));
		b.onLoad({ filter: /\/picture\/prefill\.js$/ }, () => ({
			contents: local('picture/prefill.js') + '\nexport {prefillSVG}',
			loader: 'js',
		}));
		b.onLoad({ filter: /\/builder\/inference\.js$/ }, () => ({ contents: encodeOnly, loader: 'js' }));
		b.onLoad({ filter: /\/web\/recorder\.ts$/ }, () => ({
			contents: mic,
			loader: 'ts',
			resolveDir: base,
		}));
	},
};
mkdirSync(target, { recursive: true });
const options = {
	absWorkingDir: base,
	bundle: true,
	logLevel: 'info',
	target: 'es2022',
	minify: true,
	legalComments: 'none',
	charset: 'utf8',
	plugins: [variants],
	loader: { '.wasm': 'binary' },
};
const bundle = (path, file, config = {}) =>
	build({ ...options, entryPoints: [path], outfile: join(target, file), ...config });
const script = (source, file) =>
	build({
		...options,
		stdin: { contents: source, loader: 'ts', resolveDir: join(base, 'player') },
		outfile: join(target, file),
	});
const digest = (file) =>
	JSON.stringify(
		createHash('sha256')
			.update(readFileSync(join(base, '../docs', file)))
			.digest('hex'),
	);
await Promise.all([
	bundle('player/reader.ts', 'live/reader.mjs', { format: 'esm' }),
	bundle('natural/worker.ts', 'natural.js', { define: { 'import.meta.url': 'self.location.href' } }),
	bundle('player/pocket.ts', 'pocket.js', {
		define: { TRANSFER_SHA: digest('transfer.bin'), ROWS_SHA: digest('rows.bin') },
	}),
	bundle('player/app.ts', 'player.js', {
		define: {
			CARD_NOTICE: JSON.stringify(
				[
					'natural/NOTICE',
					'natural/LICENSE.cmudict',
					'../LICENSE',
					'../NOTICE',
					'lite/NOTICE',
					'../docs/fonts/OFL.txt',
				]
					.map(local)
					.join('\n\n'),
			),
		},
		banner: { js: '/*! Includes qr by Paul Miller\n' + local('player/LICENSE.qr') + '*/' },
		format: 'esm',
	}),
	bundle('live/worker.ts', 'caramel.js'),
	bundle('player/encode.ts', 'encode.js'),
	bundle('recorder.ts', 'recorder.js', { format: 'esm' }),
	script(local('lite/decoder.js') + '\n' + local('player/instant.ts'), 'instant.js'),
]);

const template = local('player/offline.js');
const licenses = [
	'../docs/natural/NOTICES.txt',
	'profile/LICENSE.world',
	'profile/LICENSE.wasm',
	'picture/POCKET-NOTICE',
	'../NOTICE',
	'../LICENSE',
	'../LICENSE.ggml',
	'CREDITS.txt',
	'LICENSE.mlx',
	'lite/NOTICE',
	'lite/LICENSE.cmudict',
	'picture/tiny/NOTICE',
	'player/LICENSE.qr',
	'../docs/fonts/OFL.txt',
	'../docs/fonts/OFL-caveat.txt',
];
writeFileSync(
	join(target, 'NOTICES.txt'),
	'Voice.png and Voice.svg\nhttps://github.com/infinityscroll/caramel-2-gguf\n\n' +
		licenses.map((file) => file + '\n\n' + local(file).trimEnd()).join('\n\n') +
		'\n',
);
const hash = createHash('sha256').update(template);
const revisions = {};
function include(root, filename) {
	const bytes = readFileSync(join(root, filename));
	hash.update(filename).update(bytes);
	revisions[filename] = createHash('sha256').update(bytes).digest('hex');
}
for (const filename of [
	'natural.js',
	'player.js',
	'instant.js',
	'recorder.js',
	'encode.js',
	'caramel.js',
	'pocket.js',
	'live/reader.mjs',
])
	include(target, filename);
for (const filename of [
	'index.html',
	'post.css',
	'mark.svg',
	'fonts/geist.woff2',
	'Voice.svg',
	'rows.bin',
	'transfer.bin',
	'Pocket.txt',
	'Natural.txt',
	'Captain.png',
	'cards/Ada.png',
	'cards/Captain.png',
	'cards/Ada.svg',
	'cards/Captain.svg',
	'live/index.html',
	'live/style.css',
	'live/player.mjs',
	'live/audio.mjs',
	'live/source.mjs',
	'live/meter.mjs',
	'live/browser.mjs',
	'live/turn.mjs',
	'live/segment.mjs',
	'live/story.mjs',
	'live/story/worker.mjs',
])
	include(join(base, '../docs'), filename);
writeFileSync(
	join(target, 'sw.js'),
	template
		.replace('__VERSION__', hash.digest('hex').slice(0, 16))
		.replace("'__REVISIONS__'", JSON.stringify(revisions)),
);
