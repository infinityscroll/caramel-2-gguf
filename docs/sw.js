// Generated at build time. On first visit cache only the small app shell.
// Public demo voices and decoders are cached on use. The GPU loader has
// its own validated, content-addressed cache. No user inputs go in either.
const prefix = 'caramel-voice-png-static-';
const name = prefix + 'fca5e3605f18ae0c';
const core = ['index.html', 'player.js', 'post.css', 'mark.svg', 'fonts/geist.woff2'];
const revisions = {"natural.js":"e4c3d8c00ca3f82223409a1e37e8fa2961f7ca2a219bfc4fbe038b7c5cef39f1","player.js":"bbca5120195ef659b36eae8c292328b1fff8743d31cd7ef72a74f55665fcab2d","instant.js":"ec7f4a8da247f05b52ab898b2098ee589a4f7ea982eba0d80bf72e8ace341bd2","recorder.js":"d89e127e371c6ecc36a656d0cdb3d63f8da1fdfd0af345c553f2fb1fc6abed9a","encode.js":"5018e6cdcb55aeb34f41cdb0a66c373da1babc320e296a8e18a432c58d4de3c4","caramel.js":"ba68d240c6697bf33d3c6d88db61ac2d7dfc2b539f151c21518adedb18673119","pocket.js":"fdd27d8e82f6a665a30d107780289d285a17b6236c1435119086929a6028307c","live/reader.mjs":"e0a12d665c1e29390480cc2d722b488d4d39e2feac3e600266436ee620317d39","index.html":"6429778295544298430afa6918cd966b353e4e4e0b2cbf1fa25c3737db8cb3f6","post.css":"6ed6c9e1251f103c834693736f0b6c41a3e78a962e438bf47983e2dfa367d8b5","mark.svg":"4bd45e23662fb8206d63d5df16c2f1e90e5410e6e94e14ed2e509c6c7b08e1b0","fonts/geist.woff2":"19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1","Voice.svg":"acf33ef96cac95976197ed241a28f909e28c46d1365fde7e0bd32d29dd1eafae","rows.bin":"65d1a4d52e7693dd510dd318a107bfc6252997b860686c347784b100f549ce8d","transfer.bin":"ba6708fd8bb96bc28d7103f4b84d48e9e87641d982aada2dd164318342ca60b8","Pocket.txt":"66314e621577fd7d638246e21aab1dc5ae7c43e01c33c0b2985463fccc66fe8a","Natural.txt":"8418e9cb60db56bd03c92aa4e6fbafee8ae9a9ff0a7d145408a36389c0973675","Captain.png":"edc3d74602842e477224776bacdd95e0a3fe133c955bf5e1946d6b8e81b3bf9b","cards/Ada.png":"cc63785f80be9efe49183dbf7a80f458b3d2a144ddb91b8c02f810a2b635dd9a","cards/Captain.png":"cf304c91aa0eb9f6293a0ac03c82978006e4ec6b18881453649ef6094cbae53b","cards/Ada.svg":"b61488b5ca80b70d8b6bea9d66c735aecab81997af62202aeec81c73ec52dabf","cards/Captain.svg":"2a3177c41046a4f392871cda735aa8a3d9d38535f87c7b5ffce53f8f0bfff7f4","live/index.html":"28313835b460cbf32b98f0b2c6a24cd681e32bb0a43b3cdd69950b778f1177e9","live/style.css":"7567af1238d12560e76c37fee3eabeed3389bef2b68be403196966b735746a8c","live/player.mjs":"3394542c0c6324ab0099bcbdc56ba1f3acdb706474b1268f37128d99c1a1ec25","live/audio.mjs":"64c6e11c49692583d45291d997b34edaf5634ffc48ae153371d123895a21cc74","live/source.mjs":"f0f9f83def9ba550e9dc8a569075da1673d8dd0fa5896c9507bb27cb09a9e68b","live/meter.mjs":"0af37a76beff1983088d7aed361d0764ac82eab8efdfec36e5c96bc9a27bbda2","live/browser.mjs":"9cbdcc6effae1cbf015740c40b266bcffb2db5e80bc8d15a3763fcd54e8bb084","live/turn.mjs":"962ecc7d6aea6ce3343b90915ac1d7d7ab008312d978784c7cefad4592b0f432","live/segment.mjs":"7da49dbd65592104be03e6baa793334f673df8dea0ade9bea1ec9d755a7227d3","live/story.mjs":"a031cd27719d3ff705486426749b661ac8685a4bb2f46160c24e90545778858f","live/story/worker.mjs":"c0e2a5140bccf4b0f76ec32097c30ca8879fe035e4be4b1b57176d6eca054be0"};
const base = self.registration.scope;
const allowed = new Set(Object.keys(revisions).map((file) => new URL(file, base).href));
const live = new URL('live/', base).href;

// A first visit can finish loading modules before the service worker takes
// control. Fill just those gaps after a voice loads. The model loaders
// separately verify their own packs. Never cache prompts or personal files.
self.addEventListener('message', (event) => {
	if (event.data?.type !== 'cache-live') return;
	const { engine, preset } = event.data;
	if (!['natural', 'instant', 'caramel'].includes(engine)) return;
	const files = Object.keys(revisions).filter((file) => file.startsWith('live/'));
	files.push(engine + '.js');
	if (engine === 'caramel' && preset) files.push('Captain.png');
	if (engine === 'instant' && ['Ada', 'Captain'].includes(preset))
		files.push('cards/' + preset + '.png');
	event.waitUntil(
		(async () => {
			const cache = await caches.open(name);
			const missing = [];
			for (const file of files) {
				const url = new URL(file, base).href;
				if (!(await cache.match(url))) missing.push(new Request(url, { cache: 'no-cache' }));
			}
			if (missing.length) await cache.addAll(missing);
		})().catch(() => {}),
	);
});

// An update to the interface shouldn't strand an offline user with a
// cached neural model but no decoder. Migrate only byte-identical files.
async function keepUsedFiles(cache) {
	const before = (await caches.keys()).filter((id) => id.startsWith(prefix) && id !== name);
	for (const id of before) {
		const old = await caches.open(id);
		for (const [file, expected] of Object.entries(revisions)) {
			if (core.includes(file)) continue;
			const url = new URL(file, base).href;
			const saved = await old.match(url);
			if (!saved || saved.status !== 200) continue;
			const hash = await crypto.subtle.digest('SHA-256', await saved.clone().arrayBuffer());
			const hex = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
			if (hex === expected) await cache.put(url, saved);
		}
	}
}

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(name);
			await cache.addAll(core.map((path) => new Request(new URL(path, base), { cache: 'reload' })));
			await keepUsedFiles(cache).catch(() => {});
			await self.skipWaiting();
		})(),
	);
});
self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const old = (await caches.keys()).filter((id) => id.startsWith(prefix) && id !== name);
			await Promise.all(old.map((id) => caches.delete(id)));
			await self.clients.claim();
		})(),
	);
});
self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET' || req.headers.has('range')) return;
	const url = new URL(req.url);
	url.hash = '';
	const key = url.href === base || url.href === live ? new URL('index.html', url).href : url.href;
	if (!allowed.has(key)) return;
	event.respondWith(
		(async () => {
			const cache = await caches.open(name).catch(() => null);
			const hit = await cache?.match(key);
			if (hit) return hit;
			// A missing file may have changed in the new version. Revalidate it
			// so an old HTTP cache entry cannot reintroduce an obsolete worker.
			const res = await fetch(req, { cache: 'no-cache' });
			if (cache && res.status === 200 && res.type === 'basic' && !res.redirected) {
				// A failed quota write must not prevent playback.
				try {
					await cache.put(key, res.clone());
				} catch {}
			}
			return res;
		})(),
	);
});
