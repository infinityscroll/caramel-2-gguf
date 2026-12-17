/** Exercise a built site and a standalone trusted worker, offline after loading. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

const root = resolve(process.argv[2] || '../docs');
const browsers = process.argv.slice(3);
if (!browsers.length) browsers.push('chromium');
const mime = {
	js: 'text/javascript',
	html: 'text/html',
	css: 'text/css',
	svg: 'image/svg+xml',
	png: 'image/png',
	woff2: 'font/woff2',
};
const fetched = [];
const server = createServer((req, res) => {
	const path = req.url.slice(1).split('?')[0] || 'index.html';
	try {
		if (!/^[\w./-]+$/.test(path) || path.includes('..')) throw Error('Bad path');
		const data = readFileSync(join(root, path));
		if (path.startsWith('natural/')) fetched.push(path);
		res.writeHead(200, {
			'Content-Type': mime[path.split('.').at(-1)] || 'application/octet-stream',
			'Content-Length': data.length,
		});
		res.end(data);
	} catch {
		res.writeHead(404);
		res.end();
	}
});

const code = readFileSync(join(root, 'natural.js'), 'utf8');
const files = ['english.bin', 'runtime.bin', 'dictionary.bin', 'max.bin'];
const pack = files.map((name) => [name, readFileSync(join(root, 'natural', name), 'base64')]);
const other = readFileSync(join(root, 'natural', 'iris.bin'), 'base64');
const dir = mkdtempSync(join(tmpdir(), 'voice-natural-'));
const standalone = join(dir, 'index.html');
// Keep executable code separate from the data. The test file owns both.
const literal = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');
writeFileSync(
	standalone,
	'<meta charset="utf-8"><script>const source=' +
		literal(code) +
		',pack=' +
		literal(pack) +
		',other=' +
		literal(other) +
		'</script>',
);

async function connect(page, offline = false) {
	await page.evaluate((offline) => {
		const url = offline
			? URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
			: 'natural.js';
		const worker = new Worker(url);
		window.run = (data, transfer = []) =>
			new Promise((resolve, reject) => {
				const timer = setTimeout(() => reject(Error('Worker timed out')), 60000);
				worker.onerror = (event) => {
					clearTimeout(timer);
					reject(Error(event.message));
				};
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') return;
					clearTimeout(timer);
					if (data.type === 'error') return reject(Error(data.message));
					if (data.type === 'audio') {
						const { pcm, words, sampleRate } = data;
						const seconds = pcm.length / sampleRate;
						if (
							sampleRate !== 24000 ||
							seconds < 0.5 ||
							!pcm.some((x) => Math.abs(x) > 0.02) ||
							pcm.some((x) => !Number.isFinite(x) || Math.abs(x) > 1)
						)
							return reject(Error('Invalid audio samples'));
						if (
							!words.length ||
							words.some(
								(w, i) =>
									w.start < 0 ||
									w.end <= w.start ||
									w.end > seconds ||
									(i > 0 && w.start < words[i - 1].end),
							)
						)
							return reject(Error('Invalid word times'));
						return resolve({ seconds, ms: data.ms, words: words.map((w) => w.word) });
					}
					resolve(data);
				};
				worker.postMessage(data, transfer);
			});
		window.end = () => worker.terminate();
	}, offline);
}

async function test(name) {
	const type = { chromium, firefox, webkit, chrome: chromium }[name];
	assert(type, 'Use chromium, chrome, firefox or webkit.');
	const browser = await type.launch(name === 'chrome' ? { channel: 'chrome' } : {});
	try {
		const context = await browser.newContext({
			serviceWorkers: 'block',
			viewport: { width: 390, height: 844 },
		});
		const page = await context.newPage();
		const origin = 'http://127.0.0.1:' + server.address().port;
		fetched.length = 0;
		await page.goto(origin);
		await connect(page);
		const ready = await page.evaluate(() => run({ kind: 'load' }));
		assert.equal(ready.voices.length, 10);
		assert.equal(new Set(fetched).size, 13);
		await context.setOffline(true);
		const first = await page.evaluate(() =>
			run({ kind: 'speak', voice: 'iris', text: 'Give this picture a voice.' }),
		);
		assert.deepEqual(first.words, ['Give', 'this', 'picture', 'a', 'voice']);
		// Keep the same ephemeral WebKit cache alive while replacing the worker.
		if (ready.cached)
			await page.evaluate(async () => {
				window.assetsCache = await caches.open('voice-png-natural-v1');
			});
		await page.evaluate(() => end());

		// A valid gzip file for the wrong voice must fail SHA-256 even in CacheStorage.
		if (ready.cached) {
			await context.setOffline(false);
			const index = fetched.length;
			await page.evaluate(async () => {
				const cache = window.assetsCache;
				const iris = await cache.match(new URL('natural/iris.bin', location.href).href);
				if (!iris) throw Error('Cached Iris asset missing');
				await cache.put(new URL('natural/max.bin', location.href).href, iris);
			});
			await connect(page);
			await page.evaluate(() => run({ kind: 'load', voice: 'max' }));
			assert.deepEqual(fetched.slice(index), ['natural/max.bin']);
			await page.evaluate(() => end());
			await context.setOffline(true);
		}

		// Navigate to a local file after disconnecting. No service worker or network.
		const before = fetched.length;
		await page.goto(pathToFileURL(standalone).href);
		await connect(page, true);
		const embedded = await page.evaluate(async () => {
			const binary = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
			const assets = Object.fromEntries(pack.map(([name, data]) => [name, binary(data)]));
			const swapped = { ...assets, 'max.bin': binary(other) };
			try {
				await run({ kind: 'load', assets: swapped });
				throw Error('Accepted the wrong voice');
			} catch (error) {
				if (!error.message.includes('SHA-256')) throw error;
			}
			try {
				await run({ kind: 'load', assets: { 'max.bin': assets['max.bin'] } });
				throw Error('Accepted an incomplete file');
			} catch (error) {
				if (!error.message.includes('Missing packed file')) throw error;
			}
			const ready = await run({ kind: 'load', assets }, Object.values(assets));
			try {
				await run({ kind: 'style', voice: 'max', table: binary(other) });
				throw Error('Accepted the wrong replacement table');
			} catch (error) {
				if (!error.message.includes('SHA-256')) throw error;
			}
			const switched = await run({ kind: 'style', voice: 'iris', table: binary(other) });
			const changed = await run({ kind: 'speak', voice: 'iris', text: 'Give this picture a voice.' });
			const audio = await run({
				kind: 'speak',
				voice: 'max',
				text: 'The bridge is closed. Take the road along the river.',
			});
			end();
			return { ready, audio, switched, changed };
		});
		assert.deepEqual(embedded.ready.voices, ['max']);
		assert.deepEqual(embedded.switched.voices, ['max', 'iris']);
		assert.equal(embedded.changed.seconds, first.seconds);
		assert.equal(embedded.audio.words.length, 10);
		assert.equal(fetched.length, before);
		console.log(
			name,
			browser.version(),
			'site and portable worker passed',
			first.seconds,
			's and',
			embedded.audio.seconds,
			's',
		);
	} finally {
		await browser.close();
	}
}
try {
	await new Promise((done) => server.listen(0, '127.0.0.1', done));
	for (const name of browsers) await test(name);
} finally {
	server.close();
	rmSync(dir, { recursive: true, force: true });
}
