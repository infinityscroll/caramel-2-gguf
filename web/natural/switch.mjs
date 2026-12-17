/** Time the public player from a click to a new take, including voice switches.
 * Start a loopback server for docs. Run node web/natural/switch.mjs <URL>.
 * Set BROWSER to chrome (default), firefox, webkit or chromium.
 */
import { chromium, firefox, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const url = process.argv[2] || 'http://127.0.0.1:8000/';
const name = process.env.BROWSER || 'chrome';
const engine = { chrome: chromium, chromium, firefox, webkit }[name];
const browser = await engine.launch({ channel: name === 'chrome' ? 'chrome' : undefined });
const out = process.env.TAKES || mkdtempSync(join(tmpdir(), 'natural-switch-'));
try {
	const context = await browser.newContext({ acceptDownloads: true });
	const p = await context.newPage();
	p.setDefaultTimeout(120000);
	let requests = [];
	context.on('request', (r) => {
		if (r.url().startsWith(url)) requests.push(r.url().slice(url.length));
	});
	await p.goto(url + '#natural');
	await p.waitForSelector('#tone:visible');
	const tones = await p.locator('#tone option').evaluateAll((els) => els.map((el) => el.value));
	assert.equal(tones.length, 10);
	await p.fill('#message', 'Give me a new line.');
	const save = async (id, file) => {
		const [d] = await Promise.all([p.waitForEvent('download'), p.click('#' + id)]);
		const path = join(out, file);
		await d.saveAs(path);
		return statSync(path).size;
	};
	const rest = tones.filter((t) => t !== 'otis' && t !== 'iris');
	const order = ['otis', 'iris', 'otis', ...rest, 'iris', 'max', 'max'];
	const switches = [];
	for (const [n, voice] of order.entries()) {
		requests = [];
		if (n === 11) await context.setOffline(true);
		await p.selectOption('#tone', voice);
		const start = performance.now();
		await p.click('#speak');
		await p.waitForFunction(
			() =>
				!document.getElementById('wav').hidden ||
				document.getElementById('report').classList.contains('error'),
		);
		const ms = Math.round(performance.now() - start);
		assert.ok(await p.isVisible('#wav'), await p.textContent('#report'));
		const bytes = await save('wav', n + '-' + voice + '.wav');
		assert.ok(bytes > 44000);
		console.log(n, voice, ms, 'ms', bytes, 'bytes', requests.join(' '));
		if (n > 0 && n < order.length - 1) switches.push(ms);
		if (n > 0 && !process.env.BASELINE) {
			assert.ok(!requests.includes('natural.js'));
			assert.ok(
				requests.filter((r) => r.startsWith('natural/')).every((r) => r === 'natural/' + voice + '.bin'),
			);
		}
		if (await p.isVisible('#speak.running')) await p.click('#speak');
		if (n === 1 || n === 12) {
			assert.ok((await save('save', voice + '.png')) > 9e6);
			assert.ok((await save('saveSVG', voice + '.svg')) > 17e6);
		}
	}
	switches.sort((a, b) => a - b);
	assert.equal(switches.length, 12);
	console.log(name, browser.version(), 'median switch', (switches[5] + switches[6]) / 2, 'ms');
} finally {
	await browser.close();
	if (!process.env.TAKES) rmSync(out, { recursive: true, force: true });
}
