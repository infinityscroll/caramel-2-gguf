/** Browser and FFmpeg verification. Run with node web/player/movie-test.cjs. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { buildSync } = require('esbuild');
const { chromium, firefox, webkit } = require('playwright');

const dir = process.env.MOVIE_DIR
	? resolve(process.env.MOVIE_DIR)
	: fs.mkdtempSync(join(os.tmpdir(), 'voice-movie-'));
fs.mkdirSync(dir, { recursive: true });
const engines = { chrome: chromium, chromium, firefox, webkit };
const js = buildSync({
	entryPoints: [join(__dirname, 'movie.ts')],
	bundle: true,
	format: 'iife',
	globalName: 'Movie',
	target: 'es2022',
	write: false,
	minify: true,
}).outputFiles[0].contents;
assert(js.length < 100000);
fs.writeFileSync(join(dir, 'movie.js'), js);
fs.writeFileSync(
	join(dir, 'index.html'),
	'<!doctype html><meta charset="utf-8"><script src="movie.js"></script>',
);
console.log('Movie helper', js.length, 'bytes minified');

function tone(t) {
	const bright = t % 1 >= 0.5 && t % 1 < 0.71;
	return Math.sin(2 * Math.PI * t * (180 + 260 * t)) * (bright ? 0.67 : 0.07);
}
function wav(rate, n) {
	const b = Buffer.alloc(44 + 2 * n);
	b.write('RIFF');
	b.writeUInt32LE(b.length - 8, 4);
	b.write('WAVEfmt ', 8);
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(1, 20);
	b.writeUInt16LE(1, 22);
	b.writeUInt32LE(rate, 24);
	b.writeUInt32LE(rate * 2, 28);
	b.writeUInt16LE(2, 32);
	b.writeUInt16LE(16, 34);
	b.write('data', 36);
	b.writeUInt32LE(2 * n, 40);
	for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(32767 * tone(i / rate)), 44 + 2 * i);
	return b;
}

function inspect(file, length, side) {
	const ff = (...args) =>
		execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-xerror', '-i', file, ...args, 'pipe:1'], {
			maxBuffer: 64 * 1024 * 1024,
		});
	// Read the binary strip painted across the top of every frame. This catches
	// missing, duplicated, reordered and frozen frames, even across keyframes.
	const frameData = ff(
		'-map',
		'0:v:0',
		'-vf',
		'crop=iw:32:0:0,scale=8:1:flags=area,format=gray',
		'-fps_mode',
		'passthrough',
		'-f',
		'rawvideo',
	);
	const count = Math.ceil(length / 1600);
	assert.equal(frameData.length, count * 8);
	for (let i = 0; i < count; i++) {
		let code = 0;
		for (let b = 0; b < 8; b++) if (frameData[8 * i + b] > 127) code |= 1 << b;
		assert.equal(code, i & 255, 'Frame ' + i);
	}
	const pcm = ff('-map', '0:a:0', '-f', 'f32le');
	assert.equal(pcm.length, 4 * length, 'Unexpected decoded mono 48 kHz sample count');
	const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
	let xx = 0,
		yy = 0,
		xy = 0;
	for (let i = 0; i < samples.length; i++) {
		const x = samples[i],
			y = tone(i / 48000);
		xx += x * x;
		yy += y * y;
		xy += x * y;
	}
	const cc = xy / Math.sqrt(xx * yy);
	assert(cc > 0.96, 'Poor audio correlation at zero lag: ' + cc);
	return { frames: count, side, samples: samples.length, correlation: +cc.toFixed(5) };
}

async function exercise(name, browser) {
	const page = await browser.newPage({ offline: true, acceptDownloads: true });
	const requests = [];
	page.on('request', (r) => {
		if (!/^(file|blob|data):/.test(r.url())) requests.push(r.url());
	});
	try {
		await page.goto(pathToFileURL(join(dir, 'index.html')).href);
		const support = await page.evaluate(() => Movie.movieSupport());
		if (!support.available) {
			if (process.env.ALLOW_UNSUPPORTED) return console.log(name, 'No WebCodecs');
			throw Error(name + ' has no supported codec pair');
		}
		for (const [label, side, rate, n, forceWebm] of [
			['card', 1080, 24000, 74880, false],
			['fallback', 320, 48000, 48917, true],
			['resample', 320, 44100, 48739, false],
			['one-frame', 320, 24000, 512, false],
		]) {
			const wave = wav(rate, n);
			fs.writeFileSync(join(dir, label + '.wav'), wave);
			const result = await page.evaluate(
				async ({ encoded, side, forceWebm }) => {
					const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
					const rate = new DataView(bytes.buffer).getUint32(24, true);
					const pcm = Float32Array.from(new Int16Array(bytes.buffer, 44), (s) => s / 32768);
					const start = performance.now(),
						reports = [];
					const previous = AudioEncoder.prototype.configure;
					if (forceWebm)
						AudioEncoder.prototype.configure = function (config) {
							if (config.codec.startsWith('mp4a')) throw Error('Simulated AAC initialization failure');
							previous.call(this, config);
						};
					try {
						const blob = await Movie.renderMovie(
							{
								pcm,
								rate,
								side,
								paint(g, t) {
									const bright = t % 1 >= 0.5 && t % 1 < 0.71;
									g.fillStyle = bright ? '#ffe8a3' : '#23211d';
									g.fillRect(0, 0, side, side);
									g.fillStyle = '#ff652a';
									g.fillRect((t % 1) * side, 0, side / 12, side);
									g.fillStyle = '#fff7dc';
									g.beginPath();
									g.arc(side / 2, side / 2, side * 0.27, 0, Math.PI * 2);
									g.fill();
									g.fillStyle = '#221f1b';
									g.font = 'bold ' + Math.round(side / 10) + 'px sans-serif';
									g.textAlign = 'center';
									g.fillText(t.toFixed(2), side / 2, side * 0.54);
									for (let k = 0; k < 8; k++) {
										g.fillStyle = Math.round(t * 30) & (1 << k) ? 'white' : 'black';
										g.fillRect((k * side) / 8, 0, side / 8, 32);
									}
								},
							},
							(_, q) => reports.push(q),
							new AbortController().signal,
						);
						const ms = Math.round(performance.now() - start);
						const url = URL.createObjectURL(blob);
						window.save = () => {
							const a = document.createElement('a');
							a.download = 'card.' + blob.type.split('/')[1];
							a.href = url;
							a.click();
						};
						const video = document.createElement('video');
						const metadata = await new Promise((ok, fail) => {
							const timer = setTimeout(() => fail(Error('Seek timed out')), 7500);
							video.onloadedmetadata = () => {
								video.currentTime = Math.min(0.57, video.duration * 0.35);
							};
							video.onseeked = () => {
								clearTimeout(timer);
								ok([video.videoWidth, video.videoHeight, video.duration]);
							};
							video.onerror = () => fail(Error(video.error.message));
							video.src = url;
						});
						return { ms, bytes: blob.size, type: blob.type, metadata, progress: reports.at(-1) };
					} finally {
						AudioEncoder.prototype.configure = previous;
					}
				},
				{ encoded: wave.toString('base64'), side, forceWebm },
			);
			const [d] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.save())]);
			const file = join(dir, name + '-' + label + '.' + result.type.split('/')[1]);
			await d.saveAs(file);
			assert.equal(result.type, forceWebm ? 'video/webm' : 'video/' + support.format);
			assert.equal(result.progress, 1);
			assert.deepEqual(result.metadata.slice(0, 2), [side, side]);
			assert(Math.abs(result.metadata[2] - n / rate) < 0.035);
			const checked = inspect(file, Math.round((n * 48000) / rate), side);
			console.log(name, label, JSON.stringify({ ...result, ...checked }));
		}
		const tests = await page.evaluate(async () => {
			async function abort(midway) {
				const c = new AbortController();
				if (!midway) c.abort();
				try {
					await Movie.renderMovie(
						{
							pcm: new Float32Array(48000),
							rate: 48000,
							side: 320,
							paint() {
								c.abort();
							},
						},
						() => {},
						c.signal,
					);
					return false;
				} catch (e) {
					return e.name === 'AbortError';
				}
			}
			const pre = await abort(false),
				mid = await abort(true);
			const old = window.VideoEncoder;
			window.VideoEncoder = undefined;
			try {
				return [pre, mid, (await Movie.movieSupport()).available];
			} finally {
				window.VideoEncoder = old;
			}
		});
		assert.deepEqual(tests, [true, true, false]);
		assert.deepEqual(requests, []);
	} finally {
		await page.close();
	}
}

(async () => {
	for (const name of (process.env.BROWSERS || 'chrome,firefox,webkit').split(',')) {
		const b = await engines[name].launch({
			headless: true,
			...(name === 'chrome' ? { channel: 'chrome' } : {}),
		});
		try {
			await exercise(name, b);
		} finally {
			await b.close();
		}
	}
})()
	.catch((e) => {
		console.error(e);
		process.exitCode = 1;
	})
	.finally(() => {
		if (!process.env.MOVIE_DIR) fs.rmSync(dir, { recursive: true, force: true });
	});
