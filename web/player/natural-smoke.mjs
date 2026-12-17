/** Round-trip the actual Natural picture through the website and an offline SVG. */
import { chromium, firefox, webkit } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { codec } from './module.mjs';

const root = process.argv[2] || 'http://127.0.0.1:8000/';
const output = process.env.PLAYER_SHOTS || mkdtempSync(join(tmpdir(), 'natural-card-'));
mkdirSync(output, { recursive: true });
const digest = (b) => createHash('sha256').update(b).digest('hex');
// The upstream decoder includes an unseeded RandomNormalLike excitation.
// Compare every PCM sample at the original offset, without time warping.
function sameTake(a, b) {
	assert.equal(a.length, b.length);
	assert.ok(a.subarray(0, 44).equals(b.subarray(0, 44)));
	let aa = 0,
		bb = 0,
		ab = 0;
	for (let i = 44; i < a.length; i += 2) {
		const x = a.readInt16LE(i),
			y = b.readInt16LE(i);
		aa += x * x;
		bb += y * y;
		ab += x * y;
	}
	const similarity = ab / Math.sqrt(aa * bb);
	console.log('PCM cosine', similarity.toFixed(6));
	assert.ok(similarity > 0.99);
}
async function run(name) {
	const engine = { chrome: chromium, chromium, firefox, webkit }[name];
	const b = await engine.launch({ channel: name === 'chrome' ? 'chrome' : undefined });
	const dir = join(output, name);
	mkdirSync(dir, { recursive: true });
	const errors = [];
	const watch = (p) => {
		p.setDefaultTimeout(new URL(root).protocol === 'https:' ? 150000 : 45000);
		p.on('pageerror', (e) => errors.push(e.message));
		p.on('console', (m) => {
			if (m.type() === 'error') console.error(name, m.text().slice(0, 160));
		});
		return p;
	};
	const log = (...items) => console.log(name, ...items);
	const shot = async (p, id) => {
		if (process.env.PLAYER_SHOTS) await p.screenshot({ path: join(dir, id + '.png') });
	};
	const save = async (p, id, path) => {
		const [d] = await Promise.all([p.waitForEvent('download'), p.click('#' + id)]);
		await d.saveAs(join(dir, path));
		const value = readFileSync(join(dir, path));
		log(path, value.length, digest(value).slice(0, 14));
		return value;
	};
	const speak = async (p, stem) => {
		await p.click('#speak');
		await p.waitForFunction(
			() =>
				!document.getElementById('wav').hidden ||
				document.getElementById('report').classList.contains('error'),
		);
		assert.ok(await p.isVisible('#wav'), await p.textContent('#report'));
		const wav = await save(p, 'wav', stem + '.wav');
		assert.equal(wav.readUInt32LE(24), 24000);
		assert(wav.length > 62000);
		await p.waitForTimeout(370);
		await shot(p, stem + '-play');
		if (await p.isVisible('#speak.running')) await p.click('#speak');
		return wav;
	};
	const requests = [];
	const c = await b.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 920 } });
	c.on('request', (r) => requests.push(new URL(r.url()).pathname));
	let last = watch(await c.newPage());
	try {
		const p = last;
		await p.goto(root + '#natural');
		await p.waitForSelector('#tone:visible');
		assert.equal(await p.inputValue('#tone'), 'otis');
		assert.equal(requests.filter((r) => r.includes('/natural/')).length, 0);
		const text = await p.inputValue('#message');
		await shot(p, 'ready');
		const pcm = await speak(p, 'otis');
		const png = await save(p, 'save', 'Otis.png');
		const card = await codec.unpack(png);
		assert.equal(card.natural.tone, 'otis');
		assert.deepEqual(Object.keys(card.natural.assets), ['english.bin', 'dictionary.bin', 'otis.bin']);
		assert.equal(card.text, text);
		assert(!png.includes('runtime.bin'));
		const raw = await save(p, 'saveSVG', 'Otis.svg');
		assert(raw.toString('utf8', 0, 130).includes('<svg'));
		assert.equal(requests.filter((r) => r.includes('/natural/')).length, 4);
		assert.equal(
			requests.some((r) => r.includes('/model/')),
			false,
		);
		await p.setViewportSize({ width: 375, height: 812 });
		await p.evaluate(() => window.scrollTo(0, 0));
		await shot(p, 'phone');
		const urls = [];
		c.on('request', (r) => {
			if (r.url().startsWith('http')) urls.push(r.url());
		});
		await c.setOffline(true);
		const svg = (last = watch(await c.newPage()));
		await svg.goto(pathToFileURL(join(dir, 'Otis.svg')).href);
		assert.equal(await svg.locator('#line').evaluate((el) => el.value), text);
		await svg.click('#play');
		await svg.waitForFunction(
			() =>
				!['Making speech…', 'Press Play to listen'].includes(
					document.getElementById('status').textContent,
				),
		);
		assert.match(await svg.textContent('#status'), /Playing/);
		await shot(svg, 'svg');
		const wav = await save(svg, 'wav', 'file.wav');
		sameTake(wav, pcm);
		await svg.fill('#line', 'Even without the internet, this record still plays.');
		const changed = await save(svg, 'wav', 'offline.wav');
		assert.notEqual(digest(changed), digest(pcm));
		await save(svg, 'save', 'copy.svg');
		await svg.goto(pathToFileURL(join(dir, 'copy.svg')).href);
		assert.equal(
			await svg.locator('#line').evaluate((el) => el.value),
			'Even without the internet, this record still plays.',
		);
		sameTake(await save(svg, 'wav', 'saved.wav'), changed);
		assert.equal(urls.length, 0);
		await svg.close();
		// Import the actual PNG in a clean browser. It must only request the
		// independent web runtime. No graph, dictionary or voice fetches.
		const d = await b.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 920 } });
		const loaded = [];
		d.on('request', (r) => {
			const path = new URL(r.url()).pathname;
			if (path.includes('/natural/') || path.includes('/cards/')) loaded.push(path.split('/').at(-1));
		});
		const q = (last = watch(await d.newPage()));
		await q.goto(root);
		await q.waitForSelector('#speak:enabled');
		await q.setInputFiles('#file', join(dir, 'Otis.png'));
		await q.waitForSelector('#tone:visible');
		assert.equal(await q.inputValue('#message'), text);
		assert.equal(await q.inputValue('#tone'), 'otis');
		sameTake(await speak(q, 'from-card'), pcm);
		assert.deepEqual(loaded, ['runtime.bin']);
		await q.selectOption('#tone', 'iris');
		const alt = await speak(q, 'iris');
		assert.notEqual(digest(alt), digest(pcm));
		assert.deepEqual(loaded, ['runtime.bin', 'iris.bin']);
		await q.click('#tiny');
		assert.equal(await q.isVisible('#tone'), false);
		const other = await speak(q, 'instant');
		assert.notEqual(digest(other), digest(pcm));
		assert.deepEqual(errors, []);
		log('PASS. The saved file and the fresh player match. Voice change fetched one table.');
	} catch (e) {
		log(
			'status',
			await last
				.evaluate(() => [
					document.querySelector('#report')?.textContent,
					document.querySelector('#status')?.textContent,
				])
				.catch(() => ''),
			errors,
		);
		await shot(last, 'error').catch(() => {});
		throw e;
	} finally {
		await b.close();
	}
}
try {
	for (const name of (process.env.BROWSERS || 'chrome,firefox,webkit').split(',')) await run(name);
} finally {
	if (!process.env.PLAYER_SHOTS) rmSync(output, { recursive: true, force: true });
}
