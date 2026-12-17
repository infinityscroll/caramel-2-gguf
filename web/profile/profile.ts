/** The acoustic profile is 88 little-endian float32 values (352 bytes).
 * Use only the application's pinned WASM and projection model. An imported
 * card supplies data, never WebAssembly or a model URL.
 */
export const PROFILE_FLOATS = 88;
export const PROFILE_BYTES = PROFILE_FLOATS * 4;

interface World {
	memory: WebAssembly.Memory;
	_initialize(): void;
	input(): number;
	analyze(samples: number): number;
}

/** Analyze a mono 16 kHz recording locally. Invoke this in a worker. */
export async function micProfile(pcm: Float32Array, wasm: ArrayBuffer): Promise<Float32Array> {
	if (!(pcm instanceof Float32Array) || pcm.length < 32000 || pcm.length > 192000)
		throw Error('Choose 2–12 seconds of speech at 16 kHz.');
	const { instance } = await WebAssembly.instantiate(wasm);
	const w = instance.exports as unknown as World;
	w._initialize();
	try {
		new Float32Array(w.memory.buffer, w.input(), pcm.length).set(pcm);
		const p = w.analyze(pcm.length);
		if (!p) throw Error('No clear voice detected. Try speaking closer to the microphone.');
		// WORLD can grow the memory during analysis. Re-read the current buffer.
		const values = new Float32Array(w.memory.buffer, p, PROFILE_FLOATS).slice();
		if (!values.every(Number.isFinite)) throw Error('Unstable voice. Try another recording.');
		return values;
	} finally {
		new Uint8Array(w.memory.buffer).fill(0);
	}
}

const WIDTH = 2048,
	ROW_BYTES = 1152,
	OUTPUTS = 91;

// Average the 160 ms acoustic rows, skipping both fixed boundary tokens.
// A Q4_0 block holds one signed FP16 scale and 16 pairs of 4-bit values.
function meanRow(rows: Uint8Array) {
	const count = rows.length / ROW_BYTES - 2;
	if (!Number.isInteger(count) || count < 13 || count > 75) throw Error('Invalid Caramel voice length.');
	const sum = new Float64Array(WIDTH);
	let energy = 0;
	for (let start = ROW_BYTES; start < rows.length - ROW_BYTES; start += ROW_BYTES) {
		for (let p = start, k = 0; p < start + ROW_BYTES; p += 18, k += 32) {
			const h = rows[p] + (rows[p + 1] << 8);
			const exponent = (h >> 10) & 31;
			if ((h & 32767) > 0x5000) throw Error('Invalid Caramel voice data.');
			const scale =
				(h & 32768 ? -1 : 1) * ((h & 1023) + (exponent ? 1024 : 0)) * 2 ** ((exponent || 1) - 25);
			for (let i = 0; i < 16; i++) {
				const pair = rows[p + 2 + i];
				const a = scale * ((pair & 15) - 8),
					b = scale * ((pair >> 4) - 8);
				energy += a * a + b * b;
				sum[k + i] += a;
				sum[k + i + 16] += b;
			}
		}
	}
	if (energy < 1e-7 * count * WIDTH) throw Error('Empty Caramel voice data.');
	for (let i = 0; i < WIDTH; i++) sum[i] /= count;
	return sum;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Convert a decoded, checksum-verified original Caramel PNG to the compact
 * speaker profile. Speaker estimation is approximate. No GPU is required.
 */
export function cardProfile(rows: Uint8Array, model: ArrayBuffer): Float32Array {
	const offset = 16 + (2 * OUTPUTS + 2 * PROFILE_FLOATS) * 4;
	const head = new DataView(model);
	if (
		model.byteLength !== offset + OUTPUTS * WIDTH ||
		new TextDecoder().decode(new Uint8Array(model, 0, 8)) !== 'CAPR0001' ||
		head.getUint32(8, true) !== WIDTH ||
		head.getUint32(12, true) !== OUTPUTS
	)
		throw Error('Incompatible Caramel profile model.');
	const x = meanRow(rows);
	const params = new Float32Array(model, 16, (offset - 16) / 4);
	const weights = new Int8Array(model, offset);
	const y = new Float64Array(OUTPUTS);
	for (let j = 0, k = 0; j < OUTPUTS; j++) {
		let v = 0;
		for (let i = 0; i < WIDTH; i++) v += weights[k++] * x[i];
		y[j] = params[j] + params[OUTPUTS + j] * v;
	}
	// Recover conditional means from weighted moments. The final three
	// channels estimate how much speech, frication and stable voicing the
	// reference contains. These estimates are never part of the card.
	const voiced = clamp(y[2], 0.18, 0.96);
	y[0] /= voiced;
	y[2] /= clamp(y[88], 0.37, 0.99);
	for (let j = 4; j < 6; j++) y[j] /= clamp(y[90], 0.11, 0.89);
	for (let j = 8; j < 48; j++) y[j] /= voiced;
	for (let j = 64; j < 88; j++) y[j] /= clamp(y[89], 0.08, 0.7);
	const values = new Float32Array(PROFILE_FLOATS);
	for (let j = 0; j < PROFILE_FLOATS; j++) {
		const lo = params[2 * OUTPUTS + j],
			hi = params[2 * OUTPUTS + PROFILE_FLOATS + j];
		values[j] = clamp(y[j], lo, hi);
	}
	if (!values.every(Number.isFinite)) throw Error('Invalid Caramel profile model.');
	return values;
}
