import type { VoicePrint } from '../card';
import { Gpu } from '../gpu/gpu';
import { loadModel, totals } from './download';
import { renderer } from './render';

const total = totals.speak;

type Job =
	| { kind: 'load'; base?: string }
	| { kind: 'speak'; voice: VoicePrint; text: string; seed?: number; steps?: 'fast' | 10 }
	| { kind: 'cancel' };

const post = (message: unknown, transfer: Transferable[] = []) =>
	self.postMessage(message, { transfer });
let gpu: Gpu | undefined;
let speak: Awaited<ReturnType<typeof renderer>> | undefined;
let active: AbortController | undefined;
let cached = false;
let lost = '';

function close() {
	const previous = gpu;
	gpu = undefined;
	speak = undefined;
	previous?.destroy();
}

async function load(base: string, signal: AbortSignal) {
	const report = (portion: number, label: string, loaded = total) => {
		signal.throwIfAborted();
		post({ type: 'progress', portion, label, loaded, total });
	};
	report(0, 'Checking WebGPU', 0);
	if (!navigator.gpu)
		throw Error('WebGPU is unavailable. Try desktop Chrome or Edge with hardware acceleration.');
	const instance = await Gpu.create(navigator.gpu);
	gpu = instance;
	function onLoss(message: string) {
		if (gpu !== instance || lost) return;
		lost = message;
		if (active) active.abort();
		else {
			close();
			post({ type: 'error', kind: 'lost', message });
		}
	}
	instance.device.lost.then((e) => {
		if (e.reason !== 'destroyed')
			onLoss('The graphics device disconnected. Close other tabs and retry.');
	});
	instance.device.addEventListener('uncapturederror', (e) => onLoss(e.error.message));
	report(0, 'Loading Caramel', 0);
	const result = await loadModel(
		'speak',
		base,
		signal,
		(n) => report((0.88 * n) / total, 'Loading Caramel', n),
		(n) => report(0.88 + 0.06 * n, 'Preparing weights'),
	);
	cached = result.cached;
	const { main, audio } = result;
	let layers = 0;
	speak = await renderer(instance, main, audio, () =>
		report(0.94 + 0.06 * Math.min(1, ++layers / 48), 'Preparing WebGPU'),
	);
	report(1, 'Ready');
}

self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
	if (job.kind === 'cancel') {
		active?.abort();
		return;
	}
	if (active) {
		post({ type: 'error', kind: job.kind, message: 'An operation is already in progress.' });
		return;
	}
	active = new AbortController();
	const signal = active.signal;
	lost = '';
	try {
		if (job.kind === 'load') {
			if (!speak) await load(job.base ?? './model/', signal);
			signal.throwIfAborted();
			post({ type: 'ready', cached, total });
		} else {
			if (!speak) throw Error('Load Caramel before playing a voice.');
			const result = await speak(
				job.voice,
				job.text,
				job.seed ?? 42,
				job.steps ?? 'fast',
				signal,
				(pcm, n) => post({ type: 'chunk', pcm, n }, [pcm.buffer]),
			);
			signal.throwIfAborted();
			post({ type: 'audio', ...result }, [result.pcm.buffer]);
		}
	} catch (e) {
		if (lost || job.kind === 'load') close();
		if (lost) post({ type: 'error', kind: 'lost', message: lost });
		else if (signal.aborted) post({ type: 'cancelled' });
		else post({ type: 'error', kind: job.kind, message: e instanceof Error ? e.message : String(e) });
	} finally {
		active = undefined;
	}
};
