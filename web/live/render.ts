/** PNG-only renderer. Shares all numerical kernels and sampling with the
 * offline studio. It has no waveform encoder, fitter, or fixed presets.
 */
import type { VoicePrint } from '../card';
import type { Gpu } from '../gpu/gpu';
import { Ops } from '../gpu/ops';
import { AcousticModel, Generator } from '../gpu/model';
import { Vocoder } from '../gpu/vocoder';
import { masterAudio } from '../gpu/master';
import type { Gguf } from '../gpu/weights';
import { tokenizer } from '../text';
import { noise } from '../random';

const HOP = 7680,
	PATCH = 256,
	RATE = 48000;

export async function renderer(gpu: Gpu, main: Gguf, audio: Gguf, progress: () => void) {
	const d = gpu.device;
	d.pushErrorScope('out-of-memory');
	d.pushErrorScope('validation');
	const tokenize = tokenizer(main);
	const ops = new Ops(gpu);
	const m = await AcousticModel.load(gpu, ops, main, audio, progress);
	const vox = await Vocoder.load(gpu, ops, audio, m.cfg.vocoder_rates, progress);
	const voc = vox.stream(4);
	main.tensors.clear();
	audio.tensors.clear();
	await d.queue.onSubmittedWorkDone();
	const invalid = await d.popErrorScope(),
		oom = await d.popErrorScope();
	if (oom) throw Error('Insufficient graphics memory. Close other tabs and retry.');
	if (invalid) throw Error('WebGPU could not load the voice. ' + invalid.message);

	let gen: Generator | undefined;
	return async function speak(
		voice: VoicePrint,
		text: string,
		seed: number,
		steps: 'fast' | 10,
		signal: AbortSignal,
		chunk: (pcm: Float32Array, n: number) => void,
	) {
		const t0 = performance.now();
		const count = voice.embeddings.length / 1152;
		if (!Number.isInteger(count) || count < 15 || count > 77) throw Error('Invalid voice card.');
		const prompt = { name: voice.name, start: m.cfg.backbone.vocab_size, count };
		const tokens = tokenize(text, prompt);
		const { ids } = tokens;
		const limit = Math.min(250, 6 * tokens.count + 16);
		const len = ids.length + limit + 4 <= 512 ? 512 : 1024;
		if (!gen || gen.steps !== steps || gen.cacheLen !== len) {
			gen?.destroy();
			gen = undefined;
			gen = new Generator(m, len, steps);
		}
		await gen.buildTables();
		signal.throwIfAborted();
		gen.setNoise(noise(seed, limit * PATCH));
		m.replaceRows(voice.embeddings);
		try {
			// The first and last rows are delimiters. Condition on the audio
			// rows in between using the original, unfitted fusion matrix.
			const pre = await gen.prefill(ids, count - 2);
			gpu.release(pre.encOut);
			gpu.release(pre.resOut);
		} finally {
			m.replaceRows(new Uint8Array());
		}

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
				signal.throwIfAborted();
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
				signal.throwIfAborted();
				if (!i) first = performance.now() - t0;
				chunk(samples.slice(i * HOP, (i + 1) * HOP), i + 1);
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
	};
}
