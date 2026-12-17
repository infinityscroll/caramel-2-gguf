// Exercise a real local page and its single-voice export in separate browser
// processes. The offline flag is set before navigation. No microphone is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const [source, folder] = process.argv.slice(2);
if (!source || !folder) throw Error('Usage: node web/smoke.mjs Caramel.html build/voice');
const out = resolve(folder);
fs.mkdirSync(out, { recursive: true });
const card = join(out, 'Captain.png');
const compiled = join(out, 'Captain.html');
if (fs.readdirSync(out).length) throw Error('Use an empty output folder.');
const onlyCompiler = process.env.COMPILER_ONLY === '1';
async function run(file, stage) {
	const browser = await chromium.launch({ channel: 'chrome', headless: true });
	try {
		const url = pathToFileURL(resolve(file)).href;
		const page = await browser.newPage({
			acceptDownloads: true,
			offline: true,
			viewport: { width: 1192, height: 860 },
		});
		const requests = [],
			errors = [];
		page.on('request', (r) => {
			if (r.url() !== url && !r.url().startsWith('blob:')) requests.push(r.url().slice(0, 90));
		});
		page.on('pageerror', (e) => errors.push(e.message.slice(0, 300)));
		const click = async (s) => page.locator(s).click();
		async function save(s, dest) {
			const [download] = await Promise.all([
				page.waitForEvent('download', { timeout: 120000 }),
				click(s),
			]);
			await download.saveAs(dest);
		}
		async function speak(text, dest) {
			await page.fill('#line', text);
			await click('#speak');
			await page.waitForFunction(
				() =>
					document.querySelector('#wav').hasAttribute('href') ||
					document.querySelector('#error').textContent,
				null,
				{ timeout: 120000 },
			);
			assert.equal(await page.innerText('#error'), '');
			await save('#wav', dest);
			const b = fs.readFileSync(dest);
			assert.equal(b.toString('ascii', 0, 4), 'RIFF');
			assert.equal(b.readUInt32LE(24), 48000);
			assert.equal(b.readUInt32LE(40), b.length - 44);
			assert(b.length > 96044);
			assert(b.subarray(44).some((n) => n > 1));
			return b;
		}
		const start = Date.now();
		await page.goto(url, { timeout: 120000 });
		await page.waitForSelector('#model:enabled', { timeout: 90000 });
		console.log(browser.version(), Date.now() - start, 'ms to ready', await page.innerText('#power'));
		assert.equal(await page.locator('#engine').count(), 1);
		assert.equal(await page.locator('[type="application/octet-stream"]').count(), 0);
		if (!onlyCompiler) assert.equal(await page.innerText('#error'), '');
		if (stage === 'studio') {
			assert.deepEqual(await page.locator('#voices button span').allTextContents(), [
				'Ada',
				'Emil',
				'Sage',
			]);
			if (!onlyCompiler) await speak('We have a seat by the window.', join(out, 'ada.wav'));
			await click('#newVoice');
			await click('#sample');
			await page.waitForSelector('#build:enabled');
			const t = Date.now();
			await click('#build');
			await page.waitForSelector('[data-index="-1"]', { timeout: 180000 });
			console.log('Built Captain in', Date.now() - t, 'ms');
			assert.equal(await page.innerText('[data-index="-1"]'), 'Captain');
			if (!onlyCompiler)
				await speak('The last train to London leaves at midnight.', join(out, 'custom.wav'));
			await click('#saveCard');
			await save('#links a', card);
			assert(fs.statSync(card).size < 200000);
			console.log('Saved card', fs.statSync(card).size, 'bytes');
			await click('#files .x');
			await click('#model');
			await save('#links a:nth-child(1)', join(out, 'caramel-2-Q4_0.gguf'));
			await save('#links a:nth-child(2)', join(out, 'mmproj-caramel-2-Q4_0.gguf'));
		} else if (stage === 'restore') {
			// In a separate Chrome process only the PNG moves between studios.
			await page.setInputFiles('#importFile', card);
			await page.waitForSelector('#cardPrompt[open]');
			assert(await page.isDisabled('#restore'));
			assert.equal(await page.innerText('#cardName'), 'Captain');
			await page.check('#cardConsent');
			const start = Date.now();
			await click('#restore');
			await page.waitForSelector('[data-index="-1"]', { timeout: 180000 });
			console.log('Loaded PNG in', Date.now() - start, 'ms');
			if (!onlyCompiler)
				await speak('The last train to London leaves at midnight.', join(out, 'card.wav'));
			await click('#exportVoice');
			await page.waitForSelector('#links a', { timeout: 120000 });
			await save('#links a', compiled);
			assert(fs.statSync(compiled).size > 1e9);
		} else {
			assert.equal(await page.locator('#openCard').count(), 0);
			assert.equal(await page.locator('#capture').count(), 0);
			assert.equal(await page.locator('#newVoice').isVisible(), false);
			assert.deepEqual(await page.locator('#voices button span').allTextContents(), ['Captain']);
			if (!onlyCompiler) {
				const first = await speak(
					'The last train to London leaves at midnight.',
					join(out, 'reloaded.wav'),
				);
				const next = await speak(
					'We will be landing in San Francisco in about ten minutes.',
					join(out, 'new-line.wav'),
				);
				assert(!next.equals(first));
			}
		}
		assert.deepEqual(requests, []);
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
	}
}
await run(source, 'studio');
await run(source, 'restore');
await run(compiled, 'personal');
console.log(
	onlyCompiler
		? 'Offline compiler and export passed. Speech was skipped.'
		: 'Offline compilation, reload and speech passed.',
);
