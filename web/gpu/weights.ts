/** Repack the two GGUFs for WebGPU without fitting a second quantizer.
 * A GGML block contains a half-precision scale followed by 32 signed values.
 * The browser kernels use a separate scale buffer and adjacent signed nibbles.
 */
import type { Gpu } from './gpu';
import type { Linear } from './ops';
import type { StackCfg, Stack } from './model';

export interface Tensor {
	name: string;
	type: number;
	shape: number[];
	bytes: Uint8Array;
}
export type Gguf = {
	tensors: Map<string, Tensor>;
	fields: Map<string, { raw: Uint8Array; prefix?: Uint8Array }>;
};
export function get(g: Gguf, key: string): Tensor {
	const t = g.tensors.get(key);
	if (!t) throw Error('Missing Caramel tensor ' + key);
	return t;
}
const half = Float32Array.from({ length: 65536 }, (_, i) => {
	const e = (i >> 10) & 31;
	return (i & 32768 ? -1 : 1) * (e === 31 ? NaN : (i & 1023) + (e ? 1024 : 0)) * 2 ** ((e || 1) - 25);
});
export function floats(t: Tensor): Float32Array {
	const b = t.bytes;
	if (t.type === 0) return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
	if (t.type === 1) {
		const v = new Uint16Array(b.buffer, b.byteOffset, b.length / 2),
			out = new Float32Array(v.length);
		for (let i = 0; i < v.length; i++) out[i] = half[v[i]];
		return out;
	}
	if (t.type === 8) {
		if (b.length % 34 !== 0) throw Error('Truncated Q8_0 block in ' + t.name);
		const i8 = new Int8Array(b.buffer, b.byteOffset, b.byteLength);
		const out = new Float32Array((b.length / 34) * 32);
		for (let off = 0, q = 0; off < b.length; off += 34) {
			const d = half[b[off] + b[off + 1] * 256];
			for (let j = 0; j < 32; j++) out[q++] = d * i8[off + 2 + j];
		}
		return out;
	}
	throw Error('Expected floating-point weights for ' + t.name);
}
export function embed(ids: number[], table: Uint8Array): Float32Array {
	const rw = 1152;
	const out = new Float32Array(ids.length * 2048);
	let k = 0;
	for (const id of ids) {
		if (!Number.isInteger(id) || id < 0 || (id + 1) * rw > table.length) throw Error('Invalid token');
		for (let p = id * rw; p < (id + 1) * rw; p += 18) {
			const d = half[table[p] + 256 * table[p + 1]];
			for (let j = 0; j < 16; j++) {
				const byte = table[p + 2 + j];
				out[k + j] = d * ((byte & 15) - 8);
				out[k + j + 16] = d * ((byte >> 4) - 8);
			}
			k += 32;
		}
	}
	return out;
}
export function packed(tensors: Tensor[], undoRope = false) {
	const K = tensors[0].shape[1],
		N = tensors.reduce((s, t) => s + t.shape[0], 0);
	const wide = tensors.some((t) => t.type === 8);
	const out = new Uint8Array((N * K) / (wide ? 1 : 2)),
		scales = new Float32Array((N * K) / 32);
	let group = 0,
		q = 0;
	for (const t of tensors) {
		if (![2, 8].includes(t.type) || t.shape.length !== 2 || t.shape[1] !== K || K % 32 !== 0)
			throw Error('Unexpected GGUF matrix ' + t.name);
		const b = t.bytes,
			block = t.type === 8 ? 34 : 18;
		// convert.py interleaves Q and K on the backbone. The WebGPU kernels
		// rotate the two halves of each 128-dimensional head separately.
		const reorder = undoRope && /\.attn_[qk]\.weight$/.test(t.name);
		for (let r = 0; r < t.shape[0]; r++) {
			const row = reorder ? (r & ~127) + (r & 63) * 2 + ((r >> 6) & 1) : r;
			let p = row * (K / 32) * block;
			for (let x = 0; x < K; x += 32, p += block) {
				scales[group++] = half[b[p] + 256 * b[p + 1]];
				if (t.type === 8) {
					for (let j = 0; j < 32; j++) out[q++] = b[p + 2 + j];
				} else if (wide) {
					// Fused Q/K/V. Widen Q4 values exactly to match Q8 keys and values.
					for (let j = 0; j < 16; j++) {
						const v = b[p + 2 + j];
						out[q + j] = (v & 15) - 8;
						out[q + 16 + j] = (v >> 4) - 8;
					}
					q += 32;
				} else {
					for (let j = 0; j < 8; j++) {
						const l = b[p + 2 + 2 * j],
							h = b[p + 3 + 2 * j];
						out[q + j] = ((l & 15) | (h << 4)) ^ 136;
						out[q + j + 8] = ((l >> 4) | (h & 240)) ^ 136;
					}
					q += 16;
				}
			}
		}
	}
	return { K, N, wide, out, scales };
}

export class Loader {
	constructor(
		public gpu: Gpu,
		public gg: Gguf,
	) {}
	f32(name: string) {
		return this.gpu.upload(floats(get(this.gg, name)), name);
	}
	linear(names: string[], bias = false, undoRope = false): Linear {
		const tensors = names.map((k) => get(this.gg, k + '.weight'));
		const first = tensors[0];
		const B = bias ? this.f32(names[0] + '.bias') : undefined;
		if (first.type === 1 || first.type === 0) {
			return { fmt: 'f32', N: first.shape[0], K: first.shape[1], w: this.f32(first.name), bias: B };
		}
		const { K, N, wide, out, scales } = packed(tensors, undoRope);
		return {
			fmt: wide ? 'q8' : 'q4',
			N,
			K,
			G: 32,
			w: this.gpu.upload(out, first.name),
			scales: this.gpu.upload(scales, first.name + '.scales'),
			bias: B,
		};
	}
	async stack(p: string, c: StackCfg, depth: number, progress: () => void): Promise<Stack> {
		const layers = [];
		const local = p === 'a.gen.enc.' || p === 'a.gen.code.';
		for (let i = 0; i < depth; i++) {
			const key = p + 'blk.' + i + '.';
			const weight = (suffix: string) => this.f32(key + suffix + '.weight');
			const linear = (...ns: string[]) =>
				this.linear(
					ns.map((n) => key + n),
					false,
					!p,
				);
			layers.push({
				ln1: weight(local ? 'ln1' : 'attn_norm'),
				ln2: weight(local ? 'ln2' : 'ffn_norm'),
				qkv: linear('attn_q', 'attn_k', 'attn_v'),
				o: linear(local ? 'attn_out' : 'attn_output'),
				gu: linear('ffn_gate', 'ffn_up'),
				down: linear('ffn_down'),
			});
			if (i % 3 === 2) await this.gpu.device.queue.onSubmittedWorkDone();
			progress();
		}
		return {
			layers,
			norm: this.f32(p + (local ? 'post_ln' : 'output_norm') + '.weight'),
			hidden: c.hidden_size,
			inter: c.intermediate_size,
			heads: c.num_heads,
			kvh: 2,
			eps: 1e-5,
		};
	}
}
