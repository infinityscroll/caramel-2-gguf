import manifest from './manifest.json';

export const CACHE = 'voice-png-natural-v1';
export const voices = manifest.voices;
export type Assets = Record<string, ArrayBuffer>;
export const files: Record<string, { packed: number; hash: string; size: number }> = manifest.files;
export const shared = ['english.bin', 'runtime.bin', 'dictionary.bin'];
export const namesFor = (voice?: string) => {
	if (voice !== undefined && !voices.includes(voice)) throw Error('Choose an available Natural voice.');
	return [...shared, ...(voice ? [voice] : voices).map((v) => v + '.bin')];
};
export const bytesFor = (voice?: string) => namesFor(voice).reduce((a, k) => a + files[k].packed, 0);
export const naturalBytes = bytesFor();

// The file path, independent expanded size and digest are part of the trusted
// worker. Do not use a manifest, URLs or JavaScript supplied by a voice image.
async function readExact(
	stream: ReadableStream<Uint8Array>,
	limit: number,
	signal: AbortSignal,
	received?: (bytes: number) => void,
) {
	const reader = stream.getReader();
	const data = new Uint8Array(limit);
	let pos = 0;
	try {
		for (;;) {
			signal.throwIfAborted();
			const next = await reader.read();
			if (next.done) break;
			if (pos + next.value.byteLength > limit) throw Error('Natural voice file exceeds its size limit.');
			data.set(next.value, pos);
			pos += next.value.byteLength;
			received?.(pos);
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	return data.subarray(0, pos);
}

export async function verify(name: string, packed: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
	const f = files[name];
	if (!packed.length || packed.length > f.size + 65536) throw Error('Wrong size for ' + name);
	const stream = new Response(packed).body!.pipeThrough(new DecompressionStream('gzip'));
	const bytes = await readExact(stream, f.size, signal);
	if (bytes.length !== f.size) throw Error('Incomplete file ' + name);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== f.hash)
		throw Error('SHA-256 mismatch for ' + name);
	return bytes;
}

async function remote(
	name: string,
	url: URL,
	cache: Cache | undefined,
	signal: AbortSignal,
	received?: (bytes: number) => void,
) {
	const hit = await cache?.match(url).catch(() => undefined);
	if (hit?.body) {
		try {
			const packed = await readExact(hit.body, files[name].size + 65536, signal);
			return { packed, raw: await verify(name, packed, signal), cached: true };
		} catch {
			signal.throwIfAborted();
			await cache?.delete(url).catch(() => false);
		}
	}
	for (let i = 0; ; i++) {
		signal.throwIfAborted();
		try {
			const active = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
			const response = await fetch(url, {
				signal: active,
				mode: 'same-origin',
				redirect: 'error',
				credentials: 'omit',
				cache: 'no-store',
				referrerPolicy: 'no-referrer',
			});
			if (!response.ok || !response.body) throw Error('HTTP ' + response.status + ' loading ' + name);
			const packed = await readExact(response.body, files[name].size + 65536, active, received);
			const raw = await verify(name, packed, active);
			let cached = false;
			if (cache) {
				try {
					await cache.put(url, new Response(packed));
					cached = true;
				} catch {
					/* Quota can be exhausted. Playback still works. */
				}
			}
			return { packed, raw, cached };
		} catch (e) {
			signal.throwIfAborted();
			if (i >= 1) throw e;
			await new Promise((resolve) => setTimeout(resolve, 400));
		}
	}
}

// Keep the verified shared pack in memory while swapping just one table.
// The caller retains the previous pack until the next table passes verification.
export async function withVoice(
	current: Assets,
	voice: string,
	image: Assets | undefined,
	signal: AbortSignal,
) {
	const name = voice + '.bin';
	if (!voices.includes(voice)) throw Error('Choose an available Natural voice.');
	const next: Assets = {};
	for (const key of shared) next[key] = current[key];
	if (image && Object.hasOwn(image, name)) {
		await verify(name, new Uint8Array(image[name]), signal);
		next[name] = image[name];
	} else {
		const url = new URL('./natural/' + name, self.location.href);
		let cache: Cache | undefined;
		try {
			cache = await caches.open(CACHE);
		} catch {
			/* CacheStorage is optional. */
		}
		const part = await remote(name, url, cache, signal);
		next[name] = part.packed.slice().buffer;
	}
	return next;
}

// On the packaged path, only in-memory files are used. A missing file is a
// hard error and can never result in a surprise network request.
export async function loadAssets(
	options: { base?: string; assets?: Assets; voice?: string; image?: Assets },
	signal: AbortSignal,
	progress: (loaded: number, total: number) => void,
	keepPacked = false,
) {
	const { voice, assets, base = './natural/', image } = options;
	const list = namesFor(voice).filter(
		(n) => assets === undefined || !!voice || shared.includes(n) || Object.hasOwn(assets, n),
	);
	if (list.length <= shared.length) throw Error('The Natural voice is missing from this file.');
	const total = list.reduce((sum, k) => sum + files[k].packed, 0);
	const local: Assets = {};
	const bytes: Record<string, Uint8Array<ArrayBuffer>> = {};
	let loaded = 0,
		cached = true,
		root: URL | undefined,
		cache: Cache | undefined;
	if (assets === undefined) {
		root = new URL(base, self.location.href);
		if (root.origin !== self.location.origin || !['http:', 'https:'].includes(root.protocol))
			throw Error('The Natural voice files must be hosted here.');
		try {
			cache = await caches.open(CACHE);
		} catch {
			/* Private browsing can disable CacheStorage. */
		}
	}
	progress(0, total);
	// Report bytes as they arrive. Parallel fetches and retry attempts must
	// not count any part twice. Reserve the final step for verified bytes.
	const received = new Map<string, number>();
	let last = 0;
	function downloaded(name: string, size: number) {
		received.set(name, Math.min(files[name].packed - 1, size));
		const done = loaded + [...received.values()].reduce((a, b) => a + b, 0);
		if (done - last >= 65536) {
			progress(done, total);
			last = done;
		}
	}
	const stop = new AbortController();
	const active = AbortSignal.any([signal, stop.signal]);
	async function next() {
		for (;;) {
			const name = list.shift();
			if (!name) return;
			active.throwIfAborted();
			// The runtime can come from the signed-off application build or a
			// self-contained player. Never accept executable code from a PNG.
			const localFiles =
				assets ?? (name !== 'runtime.bin' && image && Object.hasOwn(image, name) ? image : undefined);
			if (localFiles !== undefined) {
				if (!Object.hasOwn(localFiles, name) || !(localFiles[name] instanceof ArrayBuffer))
					throw Error('Missing packed file ' + name);
				bytes[name] = await verify(name, new Uint8Array(localFiles[name]), active);
				if (keepPacked) local[name] = localFiles[name];
			} else {
				const part = await remote(name, new URL(name, root!), cache, active, (n) => downloaded(name, n));
				bytes[name] = part.raw;
				if (keepPacked) local[name] = part.packed.slice().buffer;
				if (!part.cached) cached = false;
			}
			active.throwIfAborted();
			received.delete(name);
			loaded += files[name].packed;
			last = Math.max(last, loaded + [...received.values()].reduce((a, b) => a + b, 0));
			progress(last, total);
		}
	}
	try {
		await Promise.all([next(), next(), next()]);
		return { bytes, cached, packed: local, total };
	} finally {
		stop.abort();
	}
}

// For trusted offline exports. Never run inference or load executable code from a card.
export async function exportAssets(
	voice: string | undefined,
	signal: AbortSignal,
	progress: (loaded: number, total: number) => void = () => {},
	base?: string,
): Promise<Assets> {
	return (await loadAssets({ voice, base }, signal, progress, true)).packed;
}
