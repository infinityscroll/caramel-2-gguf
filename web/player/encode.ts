import { loadModel, totals } from '../live/download';
import type { Gguf } from '../gpu/weights';
import simd from '../../builder/fused.wasm';
import strict from '../../builder/core.wasm';
import '../../builder/inference.js';

declare const CarVoice: (
	instance: WebAssembly.Instance,
	main: Gguf,
	audio: Gguf,
	report: (portion: number, label: string) => void,
) => (signal: Float32Array) => { embeddings: Uint8Array };

type Job = { base: string; pcm: Float32Array; name: string };
self.onmessage = async ({ data: { base, pcm, name } }: MessageEvent<Job>) => {
	const report = (portion: number, label: string, loaded = totals.record) =>
		self.postMessage({ type: 'progress', portion, label, loaded, total: totals.record });
	try {
		if (!pcm || !(pcm instanceof Float32Array) || pcm.length < 32000 || pcm.length > 192000)
			throw Error('Use 2 to 12 seconds of clear speech.');
		const { instance } = await WebAssembly.instantiate(WebAssembly.validate(simd) ? simd : strict);
		const { main, audio, cached } = await loadModel(
			'record',
			base,
			new AbortController().signal,
			(n, total) => report((n / total) * 0.73, 'Loading the voice encoder', n),
			(part) => report(0.73 + part * 0.07, 'Opening the encoder'),
		);
		const encode = CarVoice(instance, main, audio, (p, s) => report(0.8 + 0.2 * p, s));
		const { embeddings } = encode(pcm);
		self.postMessage(
			{ type: 'voice', cached, voice: { name, embeddings } },
			{ transfer: [embeddings.buffer] },
		);
	} catch (e) {
		self.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
	} finally {
		pcm?.fill(0);
	}
};
