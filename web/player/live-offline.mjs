// The first story should leave enough public assets for a different
// opening on a fresh offline navigation. No personal prompt goes in cache.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const base = process.argv[2] || 'http://127.0.0.1:8791/';
const url = new URL('live/#story', base).href;
for (const name of (process.env.BROWSERS || 'chrome').split(',')) {
	const browser = await { chrome: chromium, firefox, webkit }[name].launch(
		name === 'chrome' ? { channel: 'chrome' } : {},
	);
	try {
		const mobile = name === 'webkit';
		const context = await browser.newContext(
			mobile ? { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } } : {},
		);
		context.setDefaultTimeout(180000);
		async function story(opening) {
			const page = await context.newPage();
			const press = (selector) => (mobile ? page.tap(selector) : page.click(selector));
			const errors = [];
			page.on('pageerror', (e) => errors.push(e.message));
			await page.addInitScript(() => {
				window.played = 0;
				const start = AudioBufferSourceNode.prototype.start;
				AudioBufferSourceNode.prototype.start = function (...args) {
					window.played += this.buffer.length;
					return start.apply(this, args);
				};
			});
			await page.goto(url);
			await page.waitForFunction(
				() => document.querySelector('#story').getAttribute('aria-pressed') === 'true',
			);
			await page.fill('#script', opening);
			await press('#run');
			await page.waitForFunction(
				(prompt) =>
					(window.played > 12000 &&
						document.querySelector('#ink').textContent.length > prompt.length + 4) ||
					['Unavailable', 'Stopped'].includes(document.querySelector('#state').textContent),
				opening,
			);
			const text = await page.textContent('#ink');
			assert(
				text.startsWith(opening) && text.length > opening.length + 4,
				await page.textContent('#hint'),
			);
			assert((await page.evaluate(() => window.played)) > 12000, await page.textContent('#hint'));
			assert.deepEqual(errors, []);
			await press('#stop');
			return page;
		}
		const first = await story('Lily opened the door and saw a giant red balloon.');
		await first.waitForFunction(async () => {
			const urls = (
				await Promise.all(
					(await caches.keys()).map(async (k) =>
						(await (await caches.open(k)).keys()).map((x) => new URL(x.url).pathname),
					),
				)
			).flat();
			return (
				navigator.serviceWorker.controller &&
				[
					'/live/index.html',
					'/live/story/worker.mjs',
					'/live/story/story.bin',
					'/natural.js',
					'/natural/otis.bin',
				].every((s) => urls.some((u) => u.endsWith(s)))
			);
		});
		await context.setOffline(true);
		await story('One morning, the picture on the wall began to talk.');
		console.log(name, 'PASS. A fresh offline tab wrote and spoke a new story.');
	} finally {
		await browser.close();
	}
}
