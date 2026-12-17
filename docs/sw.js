// Generated at build time. On first visit cache only the small app shell.
// Public demo voices and decoders are cached on use. The GPU loader has
// its own validated, content-addressed cache. No user inputs go in either.
const prefix = 'caramel-voice-png-static-';
const name = prefix + '514f4702f2eef246';
const core = ['index.html', 'player.js', 'post.css', 'mark.svg', 'fonts/geist.woff2'];
const revisions = {"natural.js":"5286b65bb7a67246890a4672cf06b9eee6b743c934c4114c6acc090738594276","player.js":"9d6830efa557e5831e3445773809ba6894e54b53d87b382a7f35fd93c543666f","instant.js":"ec7f4a8da247f05b52ab898b2098ee589a4f7ea982eba0d80bf72e8ace341bd2","recorder.js":"d89e127e371c6ecc36a656d0cdb3d63f8da1fdfd0af345c553f2fb1fc6abed9a","encode.js":"5018e6cdcb55aeb34f41cdb0a66c373da1babc320e296a8e18a432c58d4de3c4","caramel.js":"ba68d240c6697bf33d3c6d88db61ac2d7dfc2b539f151c21518adedb18673119","pocket.js":"42756b49fa4817a2c01e4a13587068f3a3eb103d806d85f09bc3922d7a324906","index.html":"c0d009992e9fc729f1c597220b749eb1658598d6fa77a1f4f541f2e7f98a29e9","post.css":"f740957d3545c11a11d5288006d1f126e2c2d30b03c4b35ed7a8ade50fe7f1a3","mark.svg":"4bd45e23662fb8206d63d5df16c2f1e90e5410e6e94e14ed2e509c6c7b08e1b0","fonts/geist.woff2":"19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1","Voice.svg":"acf33ef96cac95976197ed241a28f909e28c46d1365fde7e0bd32d29dd1eafae","rows.bin":"65d1a4d52e7693dd510dd318a107bfc6252997b860686c347784b100f549ce8d","transfer.bin":"ba6708fd8bb96bc28d7103f4b84d48e9e87641d982aada2dd164318342ca60b8","Pocket.txt":"66314e621577fd7d638246e21aab1dc5ae7c43e01c33c0b2985463fccc66fe8a","Natural.txt":"c22abb74ff3d39b30ab0941cd43ffaf19dc05cd05bc8e981fd11512dccc0e4a0","Captain.png":"edc3d74602842e477224776bacdd95e0a3fe133c955bf5e1946d6b8e81b3bf9b","cards/Ada.png":"cc63785f80be9efe49183dbf7a80f458b3d2a144ddb91b8c02f810a2b635dd9a","cards/Captain.png":"cf304c91aa0eb9f6293a0ac03c82978006e4ec6b18881453649ef6094cbae53b","cards/Ada.svg":"b61488b5ca80b70d8b6bea9d66c735aecab81997af62202aeec81c73ec52dabf","cards/Captain.svg":"2a3177c41046a4f392871cda735aa8a3d9d38535f87c7b5ffce53f8f0bfff7f4"};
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
