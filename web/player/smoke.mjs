/** Real UI test. Point it at a loopback server for docs/ or a published build.
 * No full-size model fetches. No actual microphones or personal photos. */
import { chromium, webkit, firefox } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { codec } from './module.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8000/';
const docs = fileURLToPath(new URL('../../docs/', import.meta.url));
const target = process.env.PLAYER_SHOTS || mkdtempSync(join(tmpdir(), 'voice-png-'));
mkdirSync(target, { recursive: true });
const out = (browser, file) => join(target, browser + '-' + file);
const digest = (b) => createHash('sha256').update(b).digest('hex');
const wave = new Map();
async function run(name) {
	const engine = { chrome: chromium, chromium, firefox, webkit }[name];
	const browser = await engine.launch({ channel: name === 'chrome' ? 'chrome' : undefined });
	const ctx = await browser.newContext({
		viewport: { width: 1366, height: 850 },
		acceptDownloads: true,
	});
	const page = await ctx.newPage();
	const errors = [],
		net = [];
	const logError = (e) => errors.push(e.message);
	page.on('pageerror', logError);
	ctx.on('request', (r) => net.push(new URL(r.url()).pathname));
	page.setDefaultTimeout(15000);
	const save = async (id, file) => {
		const [download] = await Promise.all([page.waitForEvent('download'), page.click('#' + id)]);
		const path = out(name, file);
		await download.saveAs(path);
		return readFileSync(path);
	};
	const shot = async (file) => {
		if (process.env.PLAYER_SHOTS) await page.screenshot({ path: out(name, file + '.png') });
	};
	const status = async () => page.textContent('#report');
	const wait = async (pattern) => {
		await page.waitForFunction(
			(s) =>
				new RegExp(s, 'i').test(document.querySelector('#report').textContent) ||
				document.querySelector('#report').classList.contains('error'),
			pattern,
		);
		assert.match(await status(), new RegExp(pattern, 'i'));
	};
	const say = async (key) => {
		await page.click('#speak');
		await page.waitForFunction(
			() =>
				!document.querySelector('#wav').hidden ||
				document.querySelector('#report').classList.contains('error'),
		);
		assert.ok(await page.isVisible('#wav'), await status());
		const bytes = await save('wav', key + '.wav');
		assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
		assert.equal(bytes.readUInt32LE(24), 24000);
		assert.ok(bytes.length > 44000);
		if (wave.has(key)) assert.equal(digest(bytes), wave.get(key), 'PCM changed between runs');
		wave.set(key, digest(bytes));
		console.log(name, key, bytes.length, digest(bytes).slice(0, 16));
		if (
			await page
				.locator('#speak')
				.getAttribute('class')
				.then((s) => s.includes('running'))
		)
			await page.click('#speak');
	};
	try {
		await page.goto(base);
		await page.waitForSelector('#speak:enabled');
		await page.evaluate(() => document.fonts.ready);
		await shot('start');
		assert.ok(!net.some((url) => url.includes('cards/') || url.endsWith('/instant.js')));
		const rows = await page.evaluate(() =>
			performance.getEntriesByType('resource').map((e) => [e.name.split('/').pop(), e.encodedBodySize]),
		);
		console.log(name, 'initial', JSON.stringify(rows));
		await say('start');
		await page.fill('#message', 'I am a picture with a brand new line.');
		await say('captain');
		await page.click('#ada');
		await say('ada');
		assert.notEqual(wave.get('captain'), wave.get('ada'));
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForTimeout(120);
		await shot('phone');
		await page.click('#enlarge');
		await shot('scan');
		await page.click('#exitScan');
		await page.click('#example');
		await page.fill('#message', 'This is a message from inside a picture.');
		const bytes = await save('save', 'new.png');
		const card = await codec.unpack(bytes);
		assert.equal(card.profile, 'ada');
		assert.equal(card.text, 'This is a message from inside a picture.');
		// Round trip through the file picker. Test drag and drop below.
		await page.click('#captain');
		await page.fill('#message', 'Something else.');
		await page.setInputFiles('#file', out(name, 'new.png'));
		await wait('Opened Ada');
		assert.equal(await page.inputValue('#message'), card.text);
		assert.equal(await page.locator('#ada').getAttribute('aria-pressed'), 'true');
		await page.fill('#message', 'We can edit the words again.');
		await say('edited');
		const sq = 'Really? <text> & "tea" ]]> </textarea><image onload="throw 4"/>';
		await page.fill('#message', sq);
		const svg = await save('saveSVG', 'saved.svg');
		assert.ok(svg.toString().includes('&lt;image'));
		assert.ok(!svg.toString().includes('<image onload='));
		const made = await ctx.newPage();
		made.on('pageerror', logError);
		await made.goto(pathToFileURL(out(name, 'saved.svg')).href);
		assert.equal(await made.locator('#line').evaluate((e) => e.value), sq);
		await made.fill('#line', 'It even works here.');
		await made.click('#play');
		await made.waitForFunction(() => document.getElementById('status').textContent.includes('Playing'));
		await made.close();
		// A re-encoded JPEG has lost the private chunk. Recover the same message
		// from its QR, without following arbitrary scanned URLs.
		await page.fill('#message', card.text);
		await page.click('#ada');
		await page.evaluate(async () => {
			await document.fonts.ready;
			const c = document.createElement('canvas');
			c.width = c.height = 960;
			c.getContext('2d').drawImage(document.querySelector('#poster'), 0, 0, 960, 960);
			const image = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.78));
			const dt = new DataTransfer();
			dt.items.add(new File([image], 'compressed.jpg', { type: image.type }));
			document.querySelector('#captain').click();
			document.querySelector('#example').click();
			window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
		});
		await wait('Recovered');
		assert.equal(await page.inputValue('#message'), card.text);
		assert.equal(await page.locator('#ada').getAttribute('aria-pressed'), 'true');
		await page.setInputFiles('#file', join(docs, 'cover.png'));
		await wait('New cover');
		const photo = await save('save', 'cover.png');
		assert.ok((await codec.unpack(photo)).cover);
		const album = await save('saveSVG', 'cover.svg');
		assert.ok(album.toString().includes('href="data:image/png;base64,'));
		await page.click('#resetArt');
		await page.setInputFiles('#file', out(name, 'cover.png'));
		await wait('Opened Ada');
		assert.equal(await page.isVisible('#resetArt'), true);
		await page.setInputFiles('#file', join(docs, 'Captain.png'));
		await wait('Recognized');
		assert.equal(await page.locator('#captain').getAttribute('aria-pressed'), 'true');
		await page.fill('#message', 'I am a picture with a brand new line.');
		await say('captain');
		const bad = Buffer.from(photo);
		bad[bad.length - 64] ^= 2;
		await page.setInputFiles('#file', { name: 'bad.png', mimeType: 'image/png', buffer: bad });
		await wait('damaged');
		assert.equal(await page.locator('#captain').getAttribute('aria-pressed'), 'true');
		await page.setViewportSize({ width: 1366, height: 900 });
		await page.fill('#message', 'Give this picture a voice.');
		await page.click('#captureVoice');
		await page.click('#fullCapture');
		assert.equal(await page.isVisible('#name'), true);
		await page.click('#quickCapture');
		assert.equal(await page.isVisible('#name'), false);
		await page.click('#sample');
		await page.waitForSelector('#build:enabled');
		await shot('mic');
		await page.click('#build');
		await wait('QR is ready');
		await say('pocket');
		await shot('bot');
		const picture = await save('save', 'robot.png');
		assert.equal(await codec.unpack(picture), undefined, 'Pocket should need no private chunk');
		assert.ok(picture.byteLength < 350000);
		const pocket = await save('saveSVG', 'robot.svg');
		assert.ok(pocket.toString().includes('pocket-model'));
		await page.click('#ada');
		await page.setInputFiles('#file', out(name, 'robot.png'));
		await wait('Recovered');
		assert.equal(await page.inputValue('#message'), 'Give this picture a voice.');
		assert.equal(await page.isVisible('#resetArt'), false);
		await say('pocket');
		await page.setViewportSize({ width: 390, height: 844 });
		await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
		await shot('bot-mobile');
		await page.click('#enlarge');
		await shot('bot-scan');
		const bitmap = await page.locator('#code').evaluate((el) => {
			// Keep the quiet zone and reduce to a phone-friendly bitmap.
			const c = document.createElement('canvas');
			c.width = c.height = 428;
			c.getContext('2d').drawImage(el, 0, 0, 428, 428);
			return Array.from(c.getContext('2d').getImageData(0, 0, 428, 428).data);
		});
		await page.click('#exitScan');
		const { default: decodeQR } = await import('qr/decode.js');
		const voiceURL = decodeQR({ data: Uint8ClampedArray.from(bitmap), width: 428, height: 428 });
		const decoded = codec.parseLink(voiceURL);
		assert.equal(decoded.profile.bytes.length, 88);
		assert.equal(decoded.profile.token, codec.pocketDemo);
		assert.equal(decoded.text, 'Give this picture a voice.');
		// A messaging app may add a heading, margins and a bottom toolbar.
		// Recover the actual voice, without importing the UI as a new photo.
		for (const shift of [-0.09, 0, 0.09]) {
			await page.evaluate(async (offset) => {
				const c = document.createElement('canvas');
				c.width = 540;
				c.height = 960;
				const g = c.getContext('2d');
				g.fillStyle = '#f8f7ef';
				g.fillRect(0, 0, 540, 960);
				g.fillStyle = '#141319';
				g.font = 'bold 46px sans-serif';
				g.fillText('A voice in a picture', 33, 114);
				g.fillText('Scan to play', 33, 879);
				g.imageSmoothingQuality = 'high';
				g.drawImage(document.querySelector('#poster'), 33, 243 + offset * 540, 474, 474);
				const image = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.78));
				const dt = new DataTransfer();
				dt.items.add(new File([image], 'frame.jpg', { type: image.type }));
				document.querySelector('#ada').click();
				window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
			}, shift);
			await wait('Recovered');
			assert.equal(await page.inputValue('#message'), decoded.text);
			assert.equal(await page.isVisible('#resetArt'), false);
		}
		await page.evaluate(async () => {
			const c = document.createElement('canvas');
			c.width = c.height = 960;
			c.getContext('2d').drawImage(document.querySelector('#poster'), 0, 0, 960, 960);
			const image = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.77));
			const dt = new DataTransfer();
			dt.items.add(new File([image], 'bot.jpg', { type: image.type }));
			document.querySelector('#ada').click();
			document.querySelector('#example').click();
			window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
		});
		await wait('Recovered');
		assert.equal(await page.isVisible('#resetArt'), false);
		await say('pocket');
		await page.goto(base + new URL(voiceURL).hash);
		await wait('Shared line');
		await say('pocket');
		await page.fill('#message', 'Now I can say something new.');
		await say('pocket-edited');
		assert.notEqual(wave.get('pocket'), wave.get('pocket-edited'));
		const bot = await ctx.newPage();
		bot.on('pageerror', logError);
		await ctx.setOffline(true);
		await bot.goto(pathToFileURL(out(name, 'robot.svg')).href);
		assert.equal(await bot.locator('#line').evaluate((e) => e.value), 'Give this picture a voice.');
		await bot.fill('#line', 'And this still works.');
		await bot.click('#play');
		await bot.waitForFunction(() => document.getElementById('status').textContent.includes('Playing'));
		await bot.close();
		await ctx.setOffline(false);
		console.log(name, 'Pocket PNG, phone QR, compressed JPEG, shared URL and offline SVG passed');
		const msg = { profile: 'ada', text: 'Unplug the router and try this.' };
		await page.goto(base + new URL(codec.link(msg)).hash);
		await wait('Shared line');
		assert.equal(await page.inputValue('#message'), msg.text);
		for (const width of [320, 375, 520, 721, 875, 1040, 1433]) {
			await page.setViewportSize({ width, height: 820 });
			assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
		}
		if (await page.evaluate(() => !!navigator.serviceWorker?.controller)) {
			await ctx.setOffline(true);
			await page.reload();
			await page.waitForSelector('#speak:enabled');
			await page.fill('#message', 'I am a picture with a brand new line.');
			await say('ada');
			await ctx.setOffline(false);
			console.log(name, 'offline from fresh navigation passed');
		}
		assert.deepEqual(errors, []);
		assert.ok(
			net.every((url) => !url.includes('/model/')),
			'Unexpected large model request.',
		);
		console.log(name, 'PASS');
	} catch (e) {
		console.error(name, page.url(), errors, 'status:', await status().catch(() => ''));
		await shot('error');
		throw e;
	} finally {
		await browser.close();
	}
}
try {
	for (const name of (process.env.BROWSERS || 'chrome,firefox,webkit').split(',')) await run(name);
} finally {
	if (!process.env.PLAYER_SHOTS) rmSync(target, { recursive: true, force: true });
}
