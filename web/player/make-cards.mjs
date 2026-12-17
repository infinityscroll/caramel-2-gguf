/** Render the two sample posters once from student weights and Q4 rows.
 * No local server needed. Loaded scripts and fonts come from this checkout. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'esbuild';

const base = fileURLToPath(new URL('./', import.meta.url));
const target = fileURLToPath(new URL('../../docs/', import.meta.url));
const dir = process.argv[2];
if (!dir) throw Error('Pass a folder of student weights and Q4 rows.');
const kit = await build({
	stdin: { contents: "export * from './codec';export * from './art';", loader: 'ts', resolveDir: base },
	write: false,
	bundle: true,
	globalName: 'kit',
	target: 'es2022',
});
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
	const page = await browser.newPage();
	// crypto.subtle requires a secure execution context. Serve an empty origin
	// from Playwright and intercept every request.
	await page.route('**/*', (r) =>
		r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset=utf-8>' }),
	);
	await page.goto('https://localhost/');
	await page.addStyleTag({
		content:
			'@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,' +
			readFileSync(join(target, 'fonts/geist.woff2'), 'base64') +
			')}',
	});
	await page.addScriptTag({ content: kit.outputFiles[0].text });
	const lines = {
		captain: 'This is your captain speaking. We left the plane at home.',
		ada: 'I live inside this picture. Give me a new line to say.',
	};
	for (const [profile, text] of Object.entries(lines)) {
		const data = await page.evaluate(
			async ({ profile, text, model, print }) => {
				const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
				await document.fonts.load('650 58px Geist');
				const raw = await kit.raster(kit.cardFace(profile, text));
				const result = await kit.pack(raw, {
					text,
					profile,
					cover: false,
					weights: bytes(model),
					voice: { name: profile, embeddings: bytes(print) },
				});
				const back = await kit.unpack(result);
				if (back.text !== text || back.profile !== profile) throw Error('Invalid poster');
				const blob = new Blob([result]);
				const reader = new FileReader();
				return new Promise((ok, fail) => {
					reader.onload = () => ok(reader.result.split(',')[1]);
					reader.onerror = fail;
					reader.readAsDataURL(blob);
				});
			},
			{
				profile,
				text,
				model: readFileSync(join(dir, profile + '.bin'), 'base64'),
				print: readFileSync(join(dir, profile + '.q4'), 'base64'),
			},
		);
		const bytes = Buffer.from(data, 'base64');
		const filename = join(target, 'cards', profile[0].toUpperCase() + profile.slice(1) + '.png');
		mkdirSync(join(target, 'cards'), { recursive: true });
		writeFileSync(filename, bytes);
		console.log(filename, bytes.length);
	}
} finally {
	await browser.close();
}
