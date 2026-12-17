// Run the real offline file in Chrome. Only the pseudorandom seed is overridden.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
const [pagePath, output, plan = 'bench/baked.json'] = process.argv.slice(2);
if (!pagePath || !output)
	throw Error('Usage: node web/bench.mjs Caramel.html build/listening [bench/baked.json]');
const schedule = JSON.parse(fs.readFileSync(plan, 'utf8'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
	const page = await browser.newPage({ acceptDownloads: true });
	const url = pathToFileURL(resolve(pagePath)).href;
	const traffic = [],
		errors = [];
	page.on('request', (request) => {
		if (!request.url().startsWith('blob:') && request.url() !== url) traffic.push(request.url());
	});
	page.on('pageerror', (e) => errors.push(e.message.slice(0, 320)));
	await page.context().setOffline(true);
	// Preserve the workload. The production UI otherwise randomises the seed.
	await page.addInitScript(() => {
		window.Worker = class extends Worker {
			constructor(...args) {
				super(...args);
				this.addEventListener('message', ({ data: d }) => {
					if (d.type === 'audio')
						window.timing = { first: d.first / 1000, elapsed: d.ms / 1000, duration: d.seconds };
				});
			}
			postMessage(data, ...rest) {
				if (data.kind === 'speak') {
					window.timing = null;
					data = { ...data, seed: window.fixedSeed };
				}
				return super.postMessage(data, ...rest);
			}
		};
	});
	await page.goto(url, { timeout: 120000 });
	await page.waitForSelector('#speak:enabled', { timeout: 50000 });
	for (const tag of ['fast', 'detail']) {
		await page.click('#' + tag);
		const which = 'html-' + tag,
			dir = join(output, which);
		fs.mkdirSync(dir, { recursive: true });
		const trials = [];
		const warm = { text: 'The weather is perfect for flying today.', voice: 'ada', seed: 42 };
		for (const task of [warm, ...schedule.trials]) {
			const { file, text, voice, seed } = task;
			const index = ['ada', 'emil', 'sage'].indexOf(voice);
			assert(index !== -1);
			await page.click('[data-index="' + index + '"]');
			await page.fill('#line', text);
			await page.evaluate((n) => (window.fixedSeed = n), seed);
			await page.click('#speak');
			await page.waitForFunction(
				() => window.timing || document.querySelector('#error').textContent,
				null,
				{ timeout: 120000 },
			);
			const [timing, problem] = await page.evaluate(() => [
				window.timing,
				document.querySelector('#error').textContent,
			]);
			assert.equal(problem, '', file + ' ' + problem);
			if (!file) continue;
			const [download] = await Promise.all([page.waitForEvent('download'), page.click('#wav')]);
			const dest = join(dir, file);
			await download.saveAs(dest);
			assert.equal(fs.statSync(dest).size, 44 + Math.round(96000 * timing.duration));
			trials.push({ file, text, voice, seed, ...timing });
			if (trials.length % 10 === 0)
				console.log(which, trials.length, voice, Math.round(1000 * timing.first), 'ms');
		}
		const rs = trials.map((t) => t.first).sort((a, b) => a - b);
		const audio_s = trials.reduce((a, t) => a + t.duration, 0);
		const wall_s = trials.reduce((a, t) => a + t.elapsed, 0);
		const fmt = (v) => Number(v.toFixed(4));
		const results = {
			clips: trials.length,
			audio_s: fmt(audio_s),
			wall_s: fmt(wall_s),
			realtime: fmt(audio_s / wall_s),
			first_pcm_median_ms: fmt(500 * (rs[29] + rs[30])),
			first_pcm_bytes: 30720,
		};
		assert.deepEqual(errors, []);
		assert.deepEqual(traffic, []);
		const report = {
			build: 'Caramel.html · Chrome ' + browser.version(),
			mode: which,
			steps: tag === 'fast' ? 'calibrated six' : 10,
			prompts_sha256: schedule.prompts_sha256,
			results,
			trials,
		};
		fs.writeFileSync(join(dir, 'run.json'), JSON.stringify(report, null, 2) + '\n');
		console.log(which, results);
	}
} finally {
	await browser.close();
}
