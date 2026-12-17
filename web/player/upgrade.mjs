/** A refreshed player keeps previously used, unchanged decoders for offline playback. */
import { chromium, firefox, webkit } from 'playwright';
import assert from 'node:assert/strict';

const base = process.argv[2] || 'http://127.0.0.1:8000/';
for (const name of (process.env.BROWSERS || 'chrome').split(',')) {
	const engine = { chrome: chromium, chromium, firefox, webkit }[name];
	const b = await engine.launch({ channel: name === 'chrome' ? 'chrome' : undefined });
	try {
		const c = await b.newContext();
		// Keep the old tab alive. A private WebKit session can discard all
		// cached responses when the last page for that origin disappears.
		const previous = await c.newPage();
		await previous.goto(base + 'mark.svg');
		await previous.evaluate(async () => {
			const cache = await caches.open('caramel-voice-png-static-old');
			await cache.addAll(['instant.js', 'cards/Captain.png']);
			await cache.put('caramel.js', new Response('outdated worker'));
			await cache.put('extra.png', new Response('unrecognized data'));
		});
		const p = await c.newPage();
		await p.goto(base);
		await p.waitForFunction(() => !!navigator.serviceWorker.controller);
		const kept = await p.evaluate(async () => {
			const keys = (await caches.keys()).filter((s) => s.startsWith('caramel-voice-png-static-'));
			if (keys.length !== 1 || keys[0].endsWith('-old')) throw Error('Old cache still active');
			const urls = await (await caches.open(keys[0])).keys();
			return urls.map((u) => new URL(u.url).pathname.split('/').pop());
		});
		assert.ok(kept.includes('Captain.png') && kept.includes('instant.js'));
		assert.ok(!kept.includes('caramel.js') && !kept.includes('extra.png'));
		await c.setOffline(true);
		await p.reload();
		await p.fill('#message', 'A new line after an update.');
		await p.click('#speak');
		await p.waitForSelector('#wav:visible', { timeout: 10000 });
		console.log(name, 'PASS. Offline speech works after an update. Stale files discarded.');
	} finally {
		await b.close();
	}
}
