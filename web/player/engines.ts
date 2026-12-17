import { CACHE } from '../live/download';
import groups from '../live/model.generated.json';
import {
	loadAssets,
	withVoice,
	type Assets,
	CACHE as naturalCache,
	namesFor,
	files,
	shared as common,
} from '../natural/assets';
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
const studio = new Client('natural.js');
const studioURL = new URL('./natural/', location.href).href;
const present = new Set<string>();
let current: { voice: string; assets: Assets } | undefined, prepared: string | undefined;
export const engines = {
	naturalCost(voice: string, image?: Assets) {
		if (current?.voice === voice) return 0;
		return namesFor(voice).reduce(
			(sum, name) =>
				sum +
				((current && common.includes(name)) ||
				(name !== 'runtime.bin' && image?.[name]) ||
				present.has(studioURL + name)
					? 0
					: files[name].packed),
			0,
		);
	},
	async assets(voice: string, image: Assets | undefined, report: Report, signal: AbortSignal) {
		if (current?.voice === voice) return current.assets;
		const label = voice[0].toUpperCase() + voice.slice(1);
		if (current) {
			report('Opening ' + label + '…', 0.5);
			const assets = await withVoice(current.assets, voice, image, signal);
			signal.throwIfAborted();
			current = { voice, assets };
			return assets;
		}
		const model = await loadAssets(
			{ voice, image },
			signal,
			(done, total) => {
				report(
					'Preparing ' + label + ' · ' + Math.floor((done * 100) / total) + '%',
					(done / total) * 0.8,
				);
			},
			true,
		);
		signal.throwIfAborted();
		current = { voice, assets: model.packed };
		return current.assets;
	},
	async natural(
		text: string,
		voice: string,
		image: Assets | undefined,
		report: Report,
		signal: AbortSignal,
	) {
		if (!studio.ready || prepared !== voice) {
			const assets = await this.assets(voice, image, report, signal);
			signal.throwIfAborted();
			if (studio.ready) {
				await studio.run('ready', { kind: 'style', voice, table: assets[voice + '.bin'] }, report);
			} else {
				const prepare = (_: string, part = 0) => report('Starting the speech engine…', 0.8 + part * 0.2);
				prepare('');
				await studio.run('ready', { kind: 'load', voice, assets }, prepare);
			}
			signal.throwIfAborted();
			prepared = voice;
		}
		report('Generating speech on the CPU…');
		return studio.run('audio', { kind: 'speak', text, voice }, report);
	},
	remaining: { speak: size(playback), record: size(recording) },
	get ready() {
		return gpu.ready;
	},
	async check() {
		try {
			const cache = await caches.open(naturalCache);
			const keys = await cache.keys();
			present.clear();
			for (const req of keys) present.add(req.url);
		} catch {
			present.clear();
		}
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
		studio.close();
		current = undefined;
		present.clear();
		await Promise.all([caches.delete(CACHE), caches.delete(naturalCache)]);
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
		studio.cancel();
		compact.cancel();
		mic.cancel();
		cpu.cancel();
		gpu.cancel();
	},
};
