// Generated at build time. On first visit cache only the small app shell.
// Public demo voices and decoders are cached on use. The GPU loader has
// its own validated, content-addressed cache. No user inputs go in either.
const prefix = 'caramel-voice-png-static-';
const name = prefix + '9f24fdefd61fbae3';
const core = ['index.html', 'player.js', 'post.css', 'mark.svg', 'fonts/geist.woff2'];
const optional = [
	'pocket.js',
	'rows.bin',
	'transfer.bin',
	'Pocket.txt',
	'instant.js',
	'caramel.js',
	'encode.js',
	'recorder.js',
	'Captain.png',
	'cards/Ada.png',
	'cards/Captain.png',
	'cards/Ada.svg',
	'cards/Captain.svg',
	'Voice.svg',
];
const base = self.registration.scope;
const allowed = new Set([...core, ...optional].map((file) => new URL(file, base).href));

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(name);
			await cache.addAll(core.map((path) => new Request(new URL(path, base), { cache: 'reload' })));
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
	const key = url.href === base ? new URL('index.html', base).href : url.href;
	if (!allowed.has(key)) return;
	event.respondWith(
		(async () => {
			const cache = await caches.open(name).catch(() => null);
			const hit = await cache?.match(key);
			if (hit) return hit;
			const res = await fetch(req);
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
