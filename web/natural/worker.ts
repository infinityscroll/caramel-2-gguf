import * as ort from './ort.wasm.bundle.min.mjs';
import { loadAssets, verify, voices, type Assets } from './assets';
import { phrases } from './english';

type Load = { kind: 'load'; base?: string; assets?: Assets; voice?: string };
type Speak = { kind: 'speak'; voice: string; text: string; rate?: number };
type Style = { kind: 'style'; voice: string; table: ArrayBuffer };
const sampleRate = 24000;
const send = (data: unknown, transfer: Transferable[] = []) => self.postMessage(data, { transfer });

async function load(job: Load, signal: AbortSignal) {
	const { bytes, cached, total } = await loadAssets(job, signal, (loaded, total) =>
		send({
			type: 'progress',
			label: 'Loading Natural voices',
			portion: (0.9 * loaded) / total,
			loaded,
			total,
		}),
	);
	signal.throwIfAborted();
	send({ type: 'progress', label: 'Preparing Natural voices', portion: 0.92, loaded: total, total });
	const dict: Record<string, string> = JSON.parse(new TextDecoder().decode(bytes['dictionary.bin']));
	const styles = new Map<string, Float32Array>();
	for (const name of voices) {
		const entry = bytes[name + '.bin'];
		if (entry) styles.set(name, new Float32Array(entry.buffer, 0, 510 * 256));
	}
	ort.env.wasm.proxy = false;
	ort.env.wasm.numThreads = 1;
	// Pinned bytes and the bundled JS loader work from a file or Blob worker.
	// No CDN dependency or dynamically loaded runtime script.
	ort.env.wasm.wasmBinary = bytes['runtime.bin'].buffer;
	const session = await ort.InferenceSession.create(bytes['english.bin'], {
		executionProviders: ['wasm'],
	});
	ort.env.wasm.wasmBinary = undefined;
	signal.throwIfAborted();
	return { session, styles, dict, cached, total };
}
type Engine = Awaited<ReturnType<typeof load>>;

async function speak(engine: Engine, job: Speak, signal: AbortSignal) {
	const start = performance.now();
	const rate = job.rate ?? 1;
	if (!Number.isFinite(rate) || rate < 0.65 || rate > 1.5)
		throw Error('Choose a speed between 0.65 and 1.5.');
	const table = engine.styles.get(job.voice);
	if (!table) throw Error('This voice is not loaded.');
	const chunks = phrases(job.text, engine.dict);
	let length = 0;
	const words: { word: string; start: number; end: number }[] = [];
	const parts: Float32Array[] = [];
	for (const { ids, words: spans } of chunks) {
		signal.throwIfAborted();
		const idx = Math.min(509, ids.length - 1) * 256;
		const output = await engine.session.run({
			input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
			style: new ort.Tensor('float32', table.subarray(idx, idx + 256), [1, 256]),
			speed: new ort.Tensor('float32', Float32Array.of(rate), [1]),
		});
		signal.throwIfAborted();
		const w = output.waveform.data,
			d = Array.from(output.durations.data, Number);
		const frames = [0];
		for (const n of d) frames.push(frames.at(-1)! + n);
		const step = Math.round(w.length / frames.at(-1)!);
		if (d.length !== ids.length || !Number.isFinite(step) || step < 1 || w.length > sampleRate * 60)
			throw Error('Invalid speech length. Try a shorter line.');
		const lead = length ? Math.max(0, d[0] - 1) * step : 0;
		const trail = Math.max(0, d.at(-1)! - 1) * step;
		if (lead + trail + step >= w.length) throw Error('The model returned too little speech.');
		const pcm = w.slice(lead, w.length - trail);
		const fade = Math.min(120, Math.floor(pcm.length / 8));
		for (let i = 0; i < pcm.length; i++) {
			const x = pcm[i];
			if (!Number.isFinite(x)) throw Error('Invalid audio. Try a shorter line.');
			pcm[i] =
				Math.max(-1, Math.min(1, x)) *
				Math.min(1, Math.min(i, pcm.length - i - 1) / Math.max(1, fade - 1));
		}
		if (length) {
			const silence = new Float32Array(3600);
			parts.push(silence);
			length += silence.length;
		}
		const time = (idx: number) =>
			(length + Math.max(0, Math.min(frames[idx] * step - lead, pcm.length))) / sampleRate;
		for (const span of spans)
			words.push({ word: span.word, start: time(span.start), end: time(span.end) });
		parts.push(pcm);
		length += pcm.length;
	}
	const pcm = new Float32Array(length);
	let offset = 0;
	for (const part of parts) {
		pcm.set(part, offset);
		offset += part.length;
	}
	send({ type: 'audio', pcm, words, sampleRate, ms: Math.round(performance.now() - start) }, [
		pcm.buffer,
	]);
}

let engine: Engine | undefined;
let active: AbortController | undefined;
self.onmessage = async ({ data: job }: MessageEvent<Load | Speak | Style | { kind: 'cancel' }>) => {
	if (job.kind === 'cancel') {
		active?.abort();
		return;
	}
	if (active) {
		send({ type: 'error', kind: job.kind, message: 'Already working.' });
		return;
	}
	active = new AbortController();
	const signal = active.signal;
	try {
		if (job.kind === 'load') {
			await engine?.session.release();
			engine = undefined;
			engine = await load(job, signal);
			send({
				type: 'ready',
				cached: engine.cached,
				total: engine.total,
				voices: [...engine.styles.keys()],
			});
		} else if (job.kind === 'style') {
			if (!engine || !voices.includes(job.voice) || !(job.table instanceof ArrayBuffer))
				throw Error('Load a Natural voice first.');
			const data = await verify(job.voice + '.bin', new Uint8Array(job.table), signal);
			signal.throwIfAborted();
			engine.styles.set(job.voice, new Float32Array(data.buffer, 0, 510 * 256));
			send({ type: 'ready', cached: false, voices: [...engine.styles.keys()] });
		} else if (job.kind === 'speak') {
			if (!engine) throw Error('Load a Natural voice before playing it.');
			await speak(engine, job, signal);
		} else throw Error('Unknown voice command.');
	} catch (error) {
		if (signal.aborted) send({ type: 'cancelled' });
		else
			send({
				type: 'error',
				kind: job.kind,
				message: error instanceof Error ? error.message : String(error),
			});
	} finally {
		active = undefined;
	}
};
