import { floats, type Gguf, type Tensor } from '../gpu/weights';
import groups from './model.generated.json';

export const CACHE = 'caramel-cards-q4-v1';
export const totals = {
	speak: groups.shared.total + groups.renderer.total,
	record: groups.shared.total + groups.encoder.total,
};
type Group = typeof groups.shared;
type Part = Group['parts'][number];
type Entry = Omit<Tensor, 'bytes'> & { offset: number; size: number };

async function read(
	stream: ReadableStream<Uint8Array>,
	out: Uint8Array,
	signal: AbortSignal,
	tick?: (n: number) => void,
) {
	const reader = stream.getReader();
	let pos = 0;
	try {
		for (;;) {
			signal.throwIfAborted();
			const { done, value } = await reader.read();
			if (done) break;
			if (pos + value.length > out.length) throw Error('Oversized model part.');
			out.set(value, pos);
			pos += value.length;
			tick?.(pos);
		}
		if (pos !== out.length) throw Error('Incomplete model part.');
	} finally {
		await reader.cancel().catch(() => {});
	}
}

async function verified(
	response: Response,
	part: Part,
	signal: AbortSignal,
	tick?: (n: number) => void,
) {
	if (!response.ok || !response.body)
		throw Error('Model download failed (HTTP ' + response.status + ').');
	const bytes = new Uint8Array(part.size);
	await read(response.body, bytes, signal, tick);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
	if (hash !== part.hash) throw Error('A model file failed its SHA-256 check.');
	return bytes;
}

// A slow connection is fine. Retry a stalled response, or a damaged cache
// entry, without repeating any other completed download.
async function request(url: URL, part: Part, signal: AbortSignal, tick: (n: number) => void) {
	for (let attempt = 0; ; attempt++) {
		signal.throwIfAborted();
		const timeout = new AbortController();
		let timer: number;
		function reset() {
			clearTimeout(timer);
			timer = setTimeout(() => timeout.abort(), 30000);
		}
		try {
			reset();
			const active = AbortSignal.any([signal, timeout.signal]);
			const response = await fetch(url, {
				signal: active,
				cache: 'no-store',
				credentials: 'omit',
				redirect: 'error',
				mode: 'same-origin',
				referrerPolicy: 'no-referrer',
			});
			return await verified(response, part, active, (n) => {
				reset();
				tick(n);
			});
		} catch (e) {
			signal.throwIfAborted();
			if (attempt === 2) {
				const detail = e instanceof Error ? e.message : 'Network error.';
				throw Error(detail + ' Check your connection and retry to resume.');
			}
		} finally {
			clearTimeout(timer!);
		}
		await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
	}
}

async function download(
	manifest: Group,
	base: string,
	signal: AbortSignal,
	progress: (loaded: number) => void,
) {
	const root = new URL(base || './model/', self.location.href);
	if (
		!self.isSecureContext ||
		root.origin !== self.location.origin ||
		(root.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(root.hostname))
	)
		throw Error('Load Caramel from this site over HTTPS.');
	if (!root.pathname.endsWith('/')) root.pathname += '/';
	let cache: Cache | undefined;
	try {
		cache = await caches.open(CACHE);
	} catch {
		/* Private browsing can disable storage. This session can still play. */
	}

	const group = new AbortController();
	const active = AbortSignal.any([signal, group.signal]);
	const model = new Uint8Array(manifest.raw);
	let index = 0,
		pos = 0,
		complete = 0,
		saved = 0,
		loaded = 0,
		previous = 0;
	async function next() {
		while (index < manifest.parts.length) {
			active.throwIfAborted();
			const part = manifest.parts[index++];
			const output = model.subarray(pos, pos + part.raw);
			pos += part.raw;
			const url = new URL(part.hash + '.bin', root);
			let bytes: Uint8Array<ArrayBuffer> | undefined;
			let seen = 0;
			function tick(n: number) {
				if (n <= seen || active.aborted) return;
				loaded += n - seen;
				seen = n;
				if (loaded === manifest.total || performance.now() - previous > 80) {
					previous = performance.now();
					progress(loaded);
				}
			}
			if (cache) {
				try {
					const hit = await cache.match(url);
					if (hit) {
						bytes = await verified(hit, part, active);
						tick(part.size);
						saved++;
					}
				} catch {
					active.throwIfAborted();
					await cache?.delete(url).catch(() => {});
				}
			}
			if (!bytes) {
				bytes = await request(url, part, active, tick);
				active.throwIfAborted();
				if (cache) {
					try {
						await cache.put(url, new Response(bytes));
						saved++;
					} catch {
						cache = undefined;
					}
				}
			}
			active.throwIfAborted();
			const raw = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'));
			await read(raw, output, active);
			complete++;
		}
	}
	try {
		await Promise.all([next(), next(), next()]);
	} finally {
		group.abort();
	}
	signal.throwIfAborted();
	return { model, cached: saved === complete };
}

async function unpack(
	manifest: Group,
	main: Gguf,
	audio: Gguf,
	model: Uint8Array,
	signal: AbortSignal,
	progress: (v: number) => void,
) {
	const entries: Entry[] = JSON.parse(new TextDecoder().decode(model.subarray(0, manifest.start)));

	const scratch = new Uint8Array(Math.max(...entries.map((e) => e.size)));
	let last = performance.now();
	for (const { name, type, shape, offset, size } of entries) {
		const p = manifest.start + offset;
		const bytes = model.subarray(p, p + size);
		if (name.startsWith('tokenizer.')) {
			// Keep the small tokenizer alive without retaining the entire model.
			const prefix = bytes.slice();
			main.fields.set(name, { raw: prefix, prefix });
			continue;
		}
		const width = [4, 2, 18, 0, 0, 0, 0, 0, 34][type];
		let q = 0;
		for (let i = 0; i < width; i++) for (let j = i; j < size; j += width) scratch[j] = bytes[q++];
		bytes.set(scratch.subarray(0, size));
		const tensor = { name, type, shape, bytes };
		if (name === 'caramel.original_fusion.weight') {
			// The desktop renderer overwrites a fitted matrix with these same
			// Q8_0 values expanded to f32. Upload the expanded weights once.
			const key = 'a.gen.fusion.weight';
			audio.tensors.set(key, {
				name: key,
				type: 0,
				shape,
				bytes: new Uint8Array(floats(tensor).buffer),
			});
		} else {
			(name.startsWith('a.') ? audio : main).tensors.set(name, tensor);
		}
		if (performance.now() - last > 80) {
			progress((p + size) / model.length);
			await new Promise((resolve) => setTimeout(resolve, 0));
			signal.throwIfAborted();
			last = performance.now();
		}
	}
}

// The shared encoder is one set of files, regardless of whether recording
// or playback came first. Never choose a download based on prompt text.
export async function loadModel(
	role: keyof typeof totals,
	base: string,
	signal: AbortSignal,
	progress: (loaded: number, total: number) => void,
	preparing: (portion: number) => void,
) {
	const total = totals[role];
	const group = role === 'speak' ? groups.renderer : groups.encoder;
	const shared = await download(groups.shared, base, signal, (n) => progress(n, total));
	const task = await download(group, base, signal, (n) => progress(groups.shared.total + n, total));
	const main: Gguf = { fields: new Map(), tensors: new Map() };
	const audio: Gguf = { fields: new Map(), tensors: new Map() };
	const fraction = groups.shared.raw / (groups.shared.raw + group.raw);
	preparing(0);
	await unpack(groups.shared, main, audio, shared.model, signal, (n) => preparing(n * fraction));
	await unpack(group, main, audio, task.model, signal, (n) => preparing(fraction + n * (1 - fraction)));
	preparing(1);
	return { main, audio, cached: shared.cached && task.cached };
}
