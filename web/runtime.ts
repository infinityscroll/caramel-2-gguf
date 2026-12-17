// Browser execution of the exported GGUF pair. No native code or network.
import { Gpu } from './gpu/gpu';
import { Ops } from './gpu/ops';
import { AcousticModel, Generator } from './gpu/model';
import { Vocoder } from './gpu/vocoder';
import { masterAudio } from './gpu/master';
import { get, floats, type Gguf } from './gpu/weights';
import { tokenizer, voices, type Voice } from './text';
import { noise } from './random';

export interface CustomVoice {
	name: string;
	embeddings: Uint8Array;
	fusion: Uint8Array;
}
const HOP = 7680,
	PATCH = 256,
	RATE = 48000;

export async function openVoice(
	main: Gguf,
	audio: Gguf,
	onProgress: (v: number) => void = () => {},
	onLoss: (why: string) => void = () => {},
) {
	if (!navigator.gpu)
		throw Error(
			'WebGPU is unavailable. Open this file in recent desktop Chrome or Edge with hardware acceleration.',
		);
	const gpu = await Gpu.create(navigator.gpu);
	try {
		const d = gpu.device;
		let problem = '';
		d.lost.then((e) => {
			if (e.reason !== 'destroyed') {
				problem = 'The graphics device disconnected. Close other tabs, then reopen this page.';
				onLoss(problem);
			}
		});
		d.addEventListener('uncapturederror', (e) => {
			problem = e.error.message;
			onLoss(problem);
		});
		d.pushErrorScope('out-of-memory');
		d.pushErrorScope('validation');
		const presets = voices(main);
		const tokenize = tokenizer(main);
		const ops = new Ops(gpu);
		let count = 0;
		const progress = () => onProgress(++count / 48);
		const m = await AcousticModel.load(gpu, ops, main, audio, progress);
		// The full pair retains both the original Q8 fusion and its fitted
		// replacement. We can route actual audio rows explicitly in WebGPU.
		const base = audio.tensors.get('caramel.original_fusion.weight');
		if (base) gpu.write(m.fusion.w, 0, floats(base));
		const vox = await Vocoder.load(gpu, ops, audio, m.cfg.vocoder_rates, progress);
		const voc = vox.stream(4);
		await d.queue.onSubmittedWorkDone();
		const invalid = await d.popErrorScope(),
			oom = await d.popErrorScope();
		if (oom) throw Error('Insufficient graphics memory. Close other tabs and try again.');
		if (invalid) throw Error('WebGPU could not load the voice. ' + invalid.message);
		if (problem) throw Error(problem);
		let busy = false,
			gen: Generator | undefined;
		// Only the fusion matrix and a few token rows change on a speaker switch.
		// The captured bind groups continue to reference the same GPU buffers.
		let active: CustomVoice | undefined;
		function select(voice: number | CustomVoice): Voice {
			const next = typeof voice === 'number' ? undefined : voice;
			if (next !== active) {
				const old = get(audio, 'a.gen.fusion.weight');
				const matrix = next ? { ...old, bytes: next.fusion } : (base ?? old);
				if (next) m.replaceRows(next.embeddings);
				gpu.write(m.fusion.w, 0, floats(matrix));
				active = next;
			}
			if (typeof voice === 'number') {
				if (!presets[voice]) throw Error('Select a voice.');
				return presets[voice];
			}
			return {
				name: voice.name,
				start: m.cfg.backbone.vocab_size,
				count: voice.embeddings.length / 1152,
			};
		}
		async function speak(
			text: string,
			seed = 42,
			steps: number | 'fast' = 10,
			signal?: AbortSignal,
			chunk?: (pcm: Float32Array, n: number) => void,
			voice: number | CustomVoice = 0,
		) {
			if (problem) throw Error(problem);
			if (busy) throw Error('A line is already playing.');
			busy = true;
			const t0 = performance.now();
			try {
				const speaker = select(voice);
				const { ids, count } = tokenize(text, speaker);
				const limit = Math.min(250, 6 * count + 16);
				const len = ids.length + limit + 4 <= 512 ? 512 : 1024;
				if (!gen || gen.steps !== steps || gen.cacheLen !== len) {
					gen?.destroy();
					gen = undefined;
					gen = new Generator(m, len, steps);
				}
				await gen.buildTables();
				signal?.throwIfAborted();
				gen.setNoise(noise(seed, limit * PATCH));
				const pre = await gen.prefill(ids, base && !active ? speaker.count - 2 : 0);
				gpu.release(pre.encOut);
				gpu.release(pre.resOut);
				voc.reset();
				const decode = voc.program(4);
				const samples = new Float32Array(limit * HOP);
				const read = d.createBuffer({
					size: (HOP + 1) * 4,
					usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
				});
				let first = 0,
					used = 0;
				try {
					for (let i = 0; i < limit; i++) {
						if (problem) throw Error(problem);
						signal?.throwIfAborted();
						ops.setPos(ids.length + i, i);
						const cmd = d.createCommandEncoder();
						const flow = cmd.beginComputePass();
						gen.flowProgram.encode(flow);
						flow.end();
						cmd.copyBufferToBuffer(gen.x, 0, voc.lat, 0, PATCH * 4);
						const pass = cmd.beginComputePass();
						decode.encode(pass);
						pass.end();
						cmd.copyBufferToBuffer(gen.stopFlags, i * 4, read, 0, 4);
						cmd.copyBufferToBuffer(voc.audio, 0, read, 4, HOP * 4);
						const ar = cmd.beginComputePass();
						gen.arProgram.encode(ar);
						ar.end();
						d.queue.submit([cmd.finish()]);
						await read.mapAsync(GPUMapMode.READ);
						const buf = read.getMappedRange(),
							stop = new Uint32Array(buf, 0, 1)[0];
						samples.set(new Float32Array(buf, 4, HOP), i * HOP);
						read.unmap();
						signal?.throwIfAborted();
						if (!i) first = performance.now() - t0;
						chunk?.(samples.slice(i * HOP, (i + 1) * HOP), i + 1);
						if (i > 2 && stop === 1) {
							used = i + 1;
							break;
						}
					}
				} finally {
					read.destroy();
				}
				if (!used) throw Error('The voice missed a stopping point. Try a shorter line.');
				const pcm = masterAudio(samples.slice(0, used * HOP));
				let peak = 0;
				for (const v of pcm) peak = Math.max(peak, Math.abs(v));
				if (!Number.isFinite(peak) || peak < 0.001)
					throw Error('Silent or unstable speech. Try another line.');
				return { pcm, first, ms: performance.now() - t0, seconds: pcm.length / RATE };
			} finally {
				busy = false;
			}
		}
		return {
			speak,
			forget() {
				if (active) {
					select(0);
					m.replaceRows(new Uint8Array());
				}
			},
			destroy() {
				gen?.destroy();
				ops.arena.destroy();
				gpu.destroy();
			},
		};
	} catch (e) {
		gpu.destroy();
		throw e;
	}
}
