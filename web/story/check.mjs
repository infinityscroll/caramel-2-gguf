import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
const play = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const files = resolve(process.argv[2] ?? '.');
const targets = process.argv.slice(3);
if (!targets.length) targets.push('chromium');
const prompts = [
	'Once upon a time, there was a little fox named Max.',
	'The little robot woke up under a tree. It could not remember',
	'Lily opened the door and saw a giant red balloon.',
];
const code = readFileSync(join(files, 'worker.mjs'));
const bytes = readFileSync(join(files, 'story.bin'));
const requests = [];
const server = createServer((req, res) => {
	requests.push(req.url);
	const send = (type, data) => {
		res.writeHead(200, {
			'Content-Type': type,
			'Content-Length': data.length,
			'Content-Security-Policy':
				"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'",
		});
		res.end(data);
	};
	if (req.url === '/')
		send('text/html', Buffer.from('<!doctype html><title>Local story worker</title>'));
	else if (req.url === '/story/worker.mjs') send('text/javascript', code);
	else if (req.url === '/story/story.bin') send('application/octet-stream', bytes);
	else {
		res.writeHead(404);
		res.end();
	}
});
async function test(name) {
	const api = play[name === 'chrome' ? 'chromium' : name];
	const browser = await api.launch(name === 'chrome' ? { channel: 'chrome' } : {});
	try {
		const context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();
		const origin = 'http://127.0.0.1:' + server.address().port;
		requests.length = 0;
		await page.goto(origin);
		const started = performance.now();
		const progress = await page.evaluate(async () => {
			const worker = new Worker(new URL('./story/worker.mjs', location.href), { type: 'module' });
			window.worker = worker;
			window.job = (data) =>
				new Promise((resolve, reject) => {
					const timeout = setTimeout(() => reject(Error('Worker timed out')), 60000);
					const pieces = [];
					let first = 0,
						total = 0,
						loaded = 0;
					const start = performance.now();
					function end() {
						clearTimeout(timeout);
					}
					worker.onerror = (e) => {
						end();
						reject(Error(e.message));
					};
					worker.onmessage = ({ data: m }) => {
						if (m.type === 'progress') {
							if (m.loaded < loaded || m.loaded > m.total) {
								end();
								reject(Error('Invalid progress'));
							}
							loaded = m.loaded;
							total = m.total;
						} else if (m.type === 'ready') {
							end();
							resolve({ loaded, total });
						} else if (m.type === 'delta') {
							first ||= performance.now() - start;
							pieces.push(m.text);
						} else if (m.type === 'done') {
							end();
							resolve({ pieces, first, ms: performance.now() - start });
						} else {
							end();
							reject(Error(m.message || 'Unexpected message'));
						}
					};
					worker.postMessage(data);
				});
			return job({ kind: 'load' });
		});
		assert.deepEqual(progress, { total: bytes.length, loaded: bytes.length });
		console.log(name, browser.version(), 'ready', Math.round(performance.now() - started), 'ms');
		await context.setOffline(true);
		const results = [];
		for (let i = 0; i < prompts.length; i++) {
			const request = { kind: 'write', prompt: prompts[i], seed: 123 + i, max: 80 };
			const { pieces, first, ms } = await page.evaluate((data) => job(data), request);
			assert(
				pieces.length > 0 &&
					pieces.length <= request.max &&
					pieces.every((s) => typeof s === 'string' && s.length),
			);
			const text = pieces.join('');
			assert(!text.startsWith(request.prompt));
			results.push(text);
			console.log(
				name,
				'first',
				Math.round(first),
				'ms',
				Math.round((pieces.length * 1000) / ms),
				'tokens/s',
				request.prompt + text,
			);
		}
		const repeat = await page.evaluate(
			(prompt) => job({ kind: 'write', prompt, seed: 123, max: 80 }),
			prompts[0],
		);
		assert.equal(repeat.pieces.join(''), results[0]);
		assert.equal(requests.filter((x) => x === '/story/story.bin').length, 1);
		await page.evaluate(() => worker.terminate());
	} finally {
		await browser.close();
	}
}
try {
	await new Promise((done) => server.listen(0, '127.0.0.1', done));
	for (const target of targets) await test(target);
} finally {
	server.close();
}
