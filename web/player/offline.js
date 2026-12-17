// Generated at build time. On first visit cache only the small app shell.
// Public demo voices and decoders are cached on use. The GPU loader has
// its own validated, content-addressed cache. No user inputs go in either.
const prefix = 'caramel-voice-png-static-';
const name = prefix + '__VERSION__';
const core = ['index.html', 'player.js', 'post.css', 'mark.svg', 'fonts/geist.woff2'];
const revisions = '__REVISIONS__';
const base = self.registration.scope;
const allowed = new Set(Object.keys(revisions).map((file) => new URL(file, base).href));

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
	const key = url.href === base ? new URL('index.html', base).href : url.href;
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
