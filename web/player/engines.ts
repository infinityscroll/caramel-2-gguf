import { CACHE } from '../live/download';
import groups from '../live/model.generated.json';
import type { VoicePrint } from '../card';
const shared = groups.shared.parts;
const playback = shared.concat(groups.renderer.parts);
const recording = shared.concat(groups.encoder.parts);
const size = (list: typeof shared) => list.reduce((total, p) => total + p.size, 0);
const model = new URL('./model/', location.href).href;
export const mb = (n: number) => Math.max(1, Math.round(n / 1e6)) + ' MB';

export type Report = (detail: string, portion?: number) => void;
type WorkerResult =
	| { type: 'profile'; code: Uint8Array; weights: Uint8Array }
	| { type: 'ready'; cached: boolean }
	| {
			type: 'audio';
			pcm: Float32Array;
			sampleRate?: number;
			ms: number;
			words?: import('./art').WordTime[];
	  }
	| { type: 'voice'; voice: VoicePrint; cached: boolean };
type Reply =
	| WorkerResult
	| { type: 'progress'; label: string; portion: number; loaded: number; total: number }
	| { type: 'chunk'; pcm: Float32Array; n: number }
	| { type: 'error'; message: string }
	| { type: 'cancelled' };

class Client {
	private worker?: Worker;
	private abort?: () => void;
	ready = false;
	constructor(private script: string) {}
	close() {
		this.abort?.();
		this.abort = undefined;
		this.worker?.terminate();
		this.worker = undefined;
		this.ready = false;
	}
	run<T extends WorkerResult['type']>(
		type: T,
		payload: object,
		report: Report,
		chunk?: (pcm: Float32Array, n: number) => void,
		transfer: Transferable[] = [],
	) {
		return new Promise<Extract<WorkerResult, { type: T }>>((ok, fail) => {
			const w = (this.worker ??= new Worker(this.script));
			const done = () => {
				this.abort = undefined;
				w.onmessage = ({ data }) => {
					if (data.type === 'error') this.close();
				};
			};
			this.abort = () => {
				done();
				fail(new DOMException('Stopped.', 'AbortError'));
			};
			w.onerror = (event) => {
				done();
				this.close();
				fail(Error('The speech worker could not start. Check your connection, then reload.'));
				event.preventDefault();
			};
			w.onmessage = ({ data: d }: MessageEvent<Reply>) => {
				if (d.type === 'progress') {
					report(
						d.label +
							(d.loaded < d.total ? ' · ' + (d.loaded / 1e6).toFixed(0) + ' / ' + mb(d.total) : ''),
						d.portion,
					);
				} else if (d.type === 'chunk') chunk?.(d.pcm, d.n);
				else if (d.type === 'error' || d.type === 'cancelled') {
					done();
					this.close();
					fail(Error(d.type === 'error' ? d.message : 'Stopped.'));
				} else if (d.type === type) {
					done();
					this.ready = true;
					ok(d as Extract<WorkerResult, { type: T }>);
				}
			};
			w.postMessage(payload, transfer);
		});
	}
	cancel() {
		if (this.abort) this.close();
	}
}

const gpu = new Client('caramel.js');
const cpu = new Client('instant.js');
const mic = new Client('encode.js');
const compact = new Client('pocket.js');
export const engines = {
	remaining: { speak: size(playback), record: size(recording) },
	get ready() {
		return gpu.ready;
	},
	async check() {
		try {
			const cache = await caches.open(CACHE);
			const keys = new Set((await cache.keys()).map((req) => req.url));
			const missing = (list: typeof shared) =>
				size(list.filter((p) => !keys.has(model + p.hash + '.bin')));
			this.remaining = { speak: missing(playback), record: missing(recording) };
		} catch {
			this.remaining = { speak: size(playback), record: size(recording) };
		}
	},
	async remove() {
		gpu.close();
		mic.close();
		await caches.delete(CACHE);
		await this.check();
	},
	async encode(pcm: Float32Array, name: string, report: Report) {
		// Releasing the generator keeps the encoder's memory budget predictable.
		gpu.close();
		try {
			return await mic.run('voice', { base: model, pcm, name }, report, undefined, [pcm.buffer]);
		} finally {
			mic.close();
		}
	},
	async instant(text: string, weights: Uint8Array, report: Report) {
		return cpu.run('audio', { text, weights }, report);
	},
	async pocket(
		data: { pcm: Float32Array } | { rows: Uint8Array } | { code: Uint8Array },
		report: Report,
	) {
		return compact.run('profile', data, report, undefined, 'pcm' in data ? [data.pcm.buffer] : []);
	},
	async speak(
		text: string,
		voice: VoicePrint,
		report: Report,
		chunk: (part: Float32Array, n: number) => void,
		signal: AbortSignal,
	) {
		if (!gpu.ready) {
			const result = await gpu.run('ready', { kind: 'load', base: model }, report);
			signal.throwIfAborted();
			if (result.cached) this.remaining.speak = 0;
		}
		report('Generating on your GPU…');
		return gpu.run('audio', { kind: 'speak', text, voice, steps: 'fast', seed: 13579 }, report, chunk);
	},
	cancel() {
		compact.cancel();
		mic.cancel();
		cpu.cancel();
		gpu.cancel();
	},
};
