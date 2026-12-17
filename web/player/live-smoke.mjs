/** Exercise the public player with real speech. The small model comes
 * from a PNG. Raw samples are scheduled before the text stream ends. */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = process.argv[2] || 'http://127.0.0.1:8791/';
const browser = await chromium.launch({ channel: 'chrome' });
try {
	const page = await browser.newPage({ acceptDownloads: true });
	page.setDefaultTimeout(60000);
	const errors = [],
		requested = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('request', (r) => requested.push(new URL(r.url()).pathname));
	await page.addInitScript(() => {
		window.events = [];
		const proto = AudioBufferSourceNode.prototype;
		for (const key of ['start', 'stop']) {
			const original = proto[key];
			proto[key] = function (...args) {
				window.events.push({
					key,
					received: document.querySelector('#ink').textContent,
					length: this.buffer.length,
				});
				return original.apply(this, args);
			};
		}
	});
	await page.goto(new URL('live/', root).href);
	await page.waitForFunction(() => !document.querySelector('#run').disabled);
	await page.setInputFiles('#file', fileURLToPath(new URL('../../docs/cards/Ada.png', import.meta.url)));
	await page.waitForFunction(() => document.querySelector('#voice').value === 'png');
	await page.click('#run');
	await page.waitForFunction(() => window.events.some((e) => e.key === 'start'));
	const first = await page.evaluate(() => events[0]);
	assert(first.length > 4800);
	assert(first.received.length < (await page.inputValue('#script')).length);
	assert.equal(await page.textContent('#transcript'), await page.inputValue('#script'));
	await page.click('#stop');
	assert.equal(await page.textContent('#state'), 'Interrupted');
	assert(await page.evaluate(() => window.events.some((e) => e.key === 'stop')));
	assert(
		!requested.some(
			(x) => x.includes('story.bin') || x.includes('/model/') || x.endsWith('/natural.js'),
		),
	);
	await page.click('#story');
	await page.fill('#script', 'Once upon a time, there was a little fox named Max.');
	await page.click('#run');
	await page.waitForFunction(
		() =>
			document.querySelector('#ink').textContent.length > 55 &&
			document.querySelector('#state').textContent === 'Speaking',
	);
	assert(requested.some((x) => x.endsWith('/story/story.bin')));
	await page.click('#stop');
	await page.click('#type');
	await page.click('#run');
	await page.waitForFunction(() => document.querySelector('#go').textContent === 'Finish text');
	await page.fill('#script', 'A fresh start.');
	await page.click('#run');
	await page.waitForSelector('#save:visible');
	const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
	const bytes = [];
	for await (const b of await download.createReadStream()) bytes.push(b);
	const wav = Buffer.concat(bytes);
	assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
	assert.equal(wav.readUInt32LE(24), 24000);
	assert.equal(wav.readUInt32LE(40), wav.length - 44);
	assert(wav.length > 16000);
	assert.deepEqual(errors, []);
	console.log('Passed PNG, input/audio overlap, interruption, story generation and replacement WAV.');
} finally {
	await browser.close();
}
