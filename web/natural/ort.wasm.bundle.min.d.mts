/** Only the CPU APIs this worker uses. No dynamic runtime script loaders. */
export const env: {
	wasm: { numThreads: number; proxy: boolean; wasmBinary?: ArrayBuffer };
};
export class Tensor {
	constructor(type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: number[]);
}
export namespace InferenceSession {
	function create(
		model: Uint8Array,
		options: { executionProviders: ['wasm'] },
	): Promise<{
		run(feeds: Record<string, Tensor>): Promise<{
			waveform: { data: Float32Array };
			durations: { data: BigInt64Array };
		}>;
		release(): Promise<void>;
	}>;
}
