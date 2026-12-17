// The lexicon and DSP live in this worker. The fitted parameters arrive
// separately from a verified card. No image bytes ever become JavaScript.
declare const Captain: {
	size: number;
	load(bytes: Uint8Array): void;
	speak(
		text: string,
		options: { rate: number; pitch: number },
	): { sampleRate: number; pcm: Int16Array; words: import('./art').WordTime[] };
};
self.onmessage = ({ data }: MessageEvent<{ text: string; weights: Uint8Array }>) => {
	try {
		if (data.weights.length !== Captain.size) throw Error('This model needs a different decoder.');
		const t = performance.now();
		Captain.load(data.weights);
		const { sampleRate, pcm: audio, words } = Captain.speak(data.text, { rate: 1, pitch: 0 });
		if (!audio.length || !audio.some((v) => Math.abs(v) > 20))
			throw Error('Try a different English sentence.');
		const pcm = Float32Array.from(audio, (x) => x / 32768);
		self.postMessage(
			{ type: 'audio', pcm, sampleRate, words, ms: performance.now() - t },
			{ transfer: [pcm.buffer] },
		);
	} catch (e) {
		self.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
	}
};
export {};
