/** Use the site, save what it actually makes, and read it back as a video.
 * BROWSERS=chrome,firefox,webkit node web/player/remix.mjs <URL>
 */
import { chromium, firefox, webkit } from 'playwright';
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const out = process.env.PLAYER_SHOTS || mkdtempSync(join(tmpdir(), 'movie-ui-'));
mkdirSync(out, { recursive: true });
async function run(name) {
	const engine = { chrome: chromium, chromium, firefox, webkit }[name];
	const b = await engine.launch({ channel: name === 'chrome' ? 'chrome' : undefined });
	const c = await b.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 890 } });
	const p = await c.newPage();
	p.setDefaultTimeout(new URL(base).protocol === 'https:' ? 150000 : 30000);
	const dest = (k) => join(out, name + '-' + k);
	const status = () => p.textContent('#report'),
		log = (...a) => console.log(name, ...a);
	let errors = [];
	p.on('pageerror', (e) => errors.push(e.message));
	const shot = async (stem) => {
		if (process.env.PLAYER_SHOTS) await p.screenshot({ path: dest(stem + '.png') });
	};
	async function wait(id) {
		await p.waitForFunction(
			(id) =>
				!document.getElementById(id).hidden ||
				document.getElementById('report').classList.contains('error'),
			id,
		);
		assert.ok(await p.isVisible('#' + id), await status());
	}
	async function save(id, stem, suffix) {
		const [d] = await Promise.all([p.waitForEvent('download'), p.click('#' + id)]);
		const file = dest(stem + '.' + (suffix || d.suggestedFilename().split('.').at(-1)));
		await d.saveAs(file);
		const data = readFileSync(file);
		assert.ok(data.length > 5000);
		log(stem, data.length, file.split('.').at(-1));
		return { file, data };
	}
	try {
		for (const mode of ['instant', 'pocket', 'natural']) {
			await p.goto(base + (mode === 'instant' ? '' : '#' + mode));
			await p.waitForSelector('#speak:enabled');
			await p.evaluate(() => document.fonts.ready);
			const text = await p.inputValue('#message');
			if (mode === 'pocket') await p.setViewportSize({ width: 375, height: 810 });
			else await p.setViewportSize({ width: 1366, height: 890 });
			await p.click('#speak');
			await wait('wav');
			const original = await save('wav', mode, 'wav');
			await p.click('#movie');
			await p.waitForFunction(
				() =>
					document.getElementById('previewSheet').open ||
					document.getElementById('report').classList.contains('error'),
			);
			assert.ok(await p.isVisible('#previewSheet'), await status());
			await p.waitForFunction(() => document.getElementById('player').readyState >= 2);
			const duration = await p.evaluate(() => {
				const v = document.getElementById('player');
				v.currentTime = 0.65;
				return v.duration;
			});
			const seconds = (original.data.length - 44) / original.data.readUInt32LE(28);
			assert.ok(Math.abs(seconds - duration) < 0.1, 'bad duration ' + duration + ' vs ' + seconds);
			await p.waitForTimeout(150);
			await shot(mode + '-sheet');
			const movie = await save('saveMovie', mode);
			await p.click('#exitMovie');
			await p.click('#ada');
			await p.fill('#message', 'Try something else.');
			await p.setInputFiles('#file', movie.file);
			await p.waitForFunction(
				() =>
					document.getElementById('report').textContent.includes('Recovered') ||
					document.getElementById('report').classList.contains('error'),
			);
			assert.match(await status(), /Recovered/);
			assert.equal(await p.inputValue('#message'), text);
			assert.equal(await p.isVisible('#resetArt'), false);
			if (mode === 'natural') assert.equal(await p.inputValue('#tone'), 'otis');
			if (mode === 'pocket') assert.equal(await p.locator('#mine').getAttribute('aria-pressed'), 'true');
			await shot(mode + '-back');
			await p.click('#speak');
			await wait('wav');
			const again = await save('wav', mode + '-again', 'wav');
			if (mode !== 'natural') assert.ok(original.data.equals(again.data), 'remixed video voice changed');
			else assert.equal(again.data.length, original.data.length);
			await p.fill('#message', 'Another line.');
		}
		assert.deepEqual(errors, []);
		log('PASS. Three editable movies.');
	} catch (e) {
		console.log(name, 'status', await status(), errors);
		await shot('failure');
		throw e;
	} finally {
		await b.close();
	}
}
try {
	for (const name of (process.env.BROWSERS || 'chrome,firefox,webkit').split(',')) await run(name);
} finally {
	if (!process.env.PLAYER_SHOTS) rmSync(out, { recursive: true, force: true });
}
