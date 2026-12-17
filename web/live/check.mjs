/** Integration test using real browser WebGPU, the original Captain PNG and
 * a second synthetic speaker. Uses a fresh, temporary Chrome profile.
 * Run pack.mjs first. This binds only to the local loopback interface.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import '../../builder/gguf.js';

const [modelDir, originals] = process.argv.slice(2);
if (!originals) throw Error('Usage: node web/live/check.mjs <site/model> <gguf-directory>');
const here = fileURLToPath(new URL('.', import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, 'model.generated.json')));
const paths = (key) => manifest[key].parts.map((p) => '/model/' + p.hash + '.bin');
const files = new Set(Object.keys(manifest).flatMap(paths));
const source = globalThis.CarG.parse(readFileSync(join(originals, 'caramel-2-Q4_0.gguf')));
const table = source.tensors.get('token_embd.weight').bytes;
const ada = Array.from(table.subarray(73448 * 1152, (73448 + 35) * 1152));
const bounds = createHash('sha256')
	.update(table.subarray(0, 105 * 1152))
	.digest('hex');

async function bundle(options) {
	const result = await build({ bundle: true, target: 'es2022', write: false, ...options });
	return result.outputFiles[0].contents;
}
const api = await bundle({
	stdin: {
		contents: "export { readCard } from '../card'; export { CACHE, loadModel } from './download';",
		resolveDir: here,
	},
	globalName: 'api',
});
// Test-only hook. Trigger a real uncaptured validation error on the GPU.
// The release worker is built without this banner.
const worker = await bundle({
	entryPoints: [join(here, 'worker.ts')],
	banner: {
		js: `
let testDevice;
const requestDevice = GPUAdapter.prototype.requestDevice;
GPUAdapter.prototype.requestDevice = async function (...args) {
	return testDevice = await requestDevice.apply(this,args);
};
self.addEventListener('message', e => {
	if (e.data.kind === 'test-device-error') {
		e.stopImmediatePropagation();
		testDevice.createBuffer({size:16,usage:0});
		testDevice.queue.submit([]);
		testDevice.queue.onSubmittedWorkDone();
	}
});
`,
	},
});

const requests = [];
let retry = true;
const server = createServer((req, res) => {
	const url = req.url;
	if (url === '/') {
		res.setHeader('Content-Type', 'text/html');
		return res.end(
			'<!doctype html><link rel=icon href="data:,"><input id=card type=file><script src="/api.js"></script>',
		);
	}
	if (url === '/api.js' || url === '/worker.js') {
		res.setHeader('Content-Type', 'text/javascript');
		return res.end(url === '/api.js' ? api : worker);
	}
	if (!files.has(url)) {
		res.writeHead(404);
		res.end();
		return;
	}
	requests.push(url);
	if (retry) {
		retry = false;
		res.writeHead(503);
		res.end();
		return;
	}
	const path = join(modelDir, url.slice('/model/'.length));
	res.writeHead(200, { 'Content-Length': statSync(path).size });
	createReadStream(path).pipe(res);
});

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	const origin = 'http://127.0.0.1:' + server.address().port;
	const page = await browser.newPage();
	page.on('pageerror', (e) => console.error(e));
	const unexpected = [];
	page.on('request', (r) => {
		if (!r.url().startsWith(origin + '/') || r.method() !== 'GET') unexpected.push(r.url());
	});
	await page.goto(origin);
	await page.setInputFiles('#card', join(here, '../../docs/Captain.png'));
	await page.evaluate(async (rows) => {
		window.captain = await api.readCard(document.querySelector('#card').files[0]);
		window.ada = { name: 'ada', embeddings: Uint8Array.from(rows) };
		window.hash = async (data) =>
			Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) =>
				b.toString(16).padStart(2, '0'),
			).join('');
		window.start = () => {
			window.engine?.terminate();
			window.engine = new Worker('/worker.js');
		};
		window.ask = (kind, voice, cancel) =>
			new Promise((resolve, reject) => {
				const timeout = setTimeout(
					() => reject(Error('Timeout during ' + kind)),
					kind === 'test-device-error' ? 10000 : 120000,
				);
				let chunks = 0;
				engine.onerror = (e) => reject(Error(e.message));
				engine.onmessage = async ({ data: d }) => {
					if (d.type === 'progress' || d.type === 'chunk') {
						if (d.type === 'chunk') chunks++;
						if (cancel && (d.portion > 0.2 || chunks === 2)) {
							cancel = false;
							engine.postMessage({ kind: 'cancel' });
						}
						return;
					}
					clearTimeout(timeout);
					if (d.type === 'error' && kind !== 'test-device-error') return reject(Error(d.message));
					if (d.type === 'audio')
						return resolve({ type: d.type, seconds: d.seconds, chunks, hash: await hash(d.pcm) });
					resolve(d);
				};
				const text = 'We have a problem. The dog has figured out the doorbell.';
				engine.postMessage(
					voice ? { kind, voice: window[voice], text, seed: 13579, steps: 'fast' } : { kind },
				);
			});
		start();
	}, ada);
	const ask = async (kind, voice, cancel = false) => {
		const started = performance.now();
		const result = await page.evaluate((args) => window.ask(...args), [kind, voice, cancel]);
		console.log(kind, voice || '', result.type, Math.round(performance.now() - started), 'ms');
		return result;
	};
	assert.equal((await ask('load', null, true)).type, 'cancelled');
	const ready = await ask('load');
	assert(ready.cached && ready.type === 'ready');
	assert(requests.filter((p) => p === requests[0]).length >= 2, 'Expected automatic retry');
	assert.deepEqual(new Set(requests), new Set([...paths('shared'), ...paths('renderer')]));
	const afterLoad = requests.length;
	assert.equal((await ask('speak', 'captain', true)).type, 'cancelled');
	const captain = await ask('speak', 'captain');
	const other = await ask('speak', 'ada');
	assert(captain.chunks > 2 && other.chunks > 2 && captain.hash !== other.hash);
	assert.equal(requests.length, afterLoad, 'Synthesis made a request');

	const recorded = await page.evaluate(async () => {
		const { main, audio, cached } = await api.loadModel(
			'record',
			'./model/',
			new AbortController().signal,
			() => {},
			() => {},
		);
		if (
			!cached ||
			!audio.tensors.has('a.vae.enc.conv_in.weight') ||
			!audio.tensors.has('a.gen.rope_factors') ||
			!audio.tensors.has('a.gen.enc_to_lm.weight')
		)
			throw Error('Incomplete recording model');
		return hash(main.tensors.get('token_embd.weight').bytes);
	});
	assert.equal(recorded, bounds);
	console.log('Encoder and shared tensors loaded');
	assert.deepEqual(requests.slice(afterLoad).sort(), paths('encoder').sort());
	const fault = await ask('test-device-error');
	assert.equal(fault.kind, 'lost');
	const bad = paths('renderer')[0],
		beforeRepair = requests.length;
	await page.evaluate(async (path) => {
		const cache = await caches.open(api.CACHE);
		const bytes = new Uint8Array(await (await cache.match(path)).arrayBuffer());
		bytes[0] ^= 1;
		await cache.put(path, new Response(bytes));
	}, bad);
	assert.equal((await ask('load')).type, 'ready');
	assert.deepEqual(requests.slice(beforeRepair), [bad]);

	// Bootstrap a clean worker shell first. Disable all networking before
	// loading any weights or synthesising from the PNG in the new worker.
	const response = page.waitForResponse((r) => r.url() === origin + '/worker.js');
	await page.evaluate(() => start());
	await (await response).finished();
	await page.context().setOffline(true);
	assert.equal((await ask('load')).cached, true);
	assert.deepEqual(await ask('speak', 'captain'), captain);
	assert.deepEqual(unexpected, []);
	console.log(
		browser.version(),
		'PASS',
		ready.total,
		'bytes',
		captain.seconds,
		other.seconds,
		'seconds',
	);
} finally {
	await browser.close();
	server.close();
}
