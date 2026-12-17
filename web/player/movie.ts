/** Offline, frame-by-frame export. The narration never goes to an audio device. */
import { RATE, FPS, mp4, webm, type Track, type Bytes } from './movie-box';

export type MovieInput = {
	pcm: Float32Array;
	rate: number;
	side: number;
	paint: (ctx: CanvasRenderingContext2D, seconds: number) => void;
};
type Format = 'mp4' | 'webm';
type Progress = (text: string, portion: number) => void;

function settings(format: Format, side: number) {
	const avc = format === 'mp4';
	const audio: AudioEncoderConfig = {
		codec: avc ? 'mp4a.40.2' : 'opus',
		sampleRate: RATE,
		numberOfChannels: 1,
		bitrate: 96000,
	};
	const video: VideoEncoderConfig = {
		codec: avc ? 'avc1.420028' : 'vp8',
		width: side,
		height: side,
		framerate: FPS,
		bitrate: Math.max(800000, Math.round(7_000_000 * (side / 1080) ** 2)),
		latencyMode: 'realtime',
		...(avc ? { avc: { format: 'avc' as const } } : {}),
	};
	return { audio, video };
}
async function supports(format: Format, side: number) {
	try {
		const config = settings(format, side);
		const [a, v] = await Promise.all([
			AudioEncoder.isConfigSupported(config.audio),
			VideoEncoder.isConfigSupported(config.video),
		]);
		return !!a.supported && !!v.supported;
	} catch {
		return false;
	}
}
async function formats(side: number) {
	if (
		typeof VideoFrame === 'undefined' ||
		typeof AudioData === 'undefined' ||
		typeof OfflineAudioContext === 'undefined'
	)
		return [];
	const order: Format[] = ['mp4', 'webm'];
	const ok = await Promise.all(order.map((f) => supports(f, side)));
	return order.filter((_, i) => ok[i]);
}
export async function movieSupport(side = 1080): Promise<{ available: boolean; format: Format | null }> {
	const [format] = await formats(side);
	return { available: !!format, format: format ?? null };
}
// Cold hardware initialization can take longer than encoding a short card.
// Use the software AVC path when advertised, retaining the platform default
// on devices that only provide hardware AVC.
async function chooseVideo(config: VideoEncoderConfig) {
	if (config.codec.startsWith('avc')) {
		const cpu: VideoEncoderConfig = { ...config, hardwareAcceleration: 'prefer-software' };
		try {
			if ((await VideoEncoder.isConfigSupported(cpu)).supported) return cpu;
		} catch {}
	}
	return config;
}
class PaintFailure extends Error {}
function check(signal: AbortSignal) {
	if (signal.aborted) throw new DOMException('Movie export cancelled.', 'AbortError');
}
function guarded<T>(job: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const cancel = () => reject(new DOMException('Movie export cancelled.', 'AbortError'));
		const timeout = setTimeout(() => reject(Error('The encoder timed out.')), 30000);
		signal.addEventListener('abort', cancel, { once: true });
		if (signal.aborted) cancel();
		job.then(resolve, reject).finally(() => {
			signal.removeEventListener('abort', cancel);
			clearTimeout(timeout);
		});
	});
}
async function samples(input: MovieInput, signal: AbortSignal) {
	const { pcm, rate } = input;
	if (rate === RATE) return pcm;
	const n = Math.max(1, Math.round((pcm.length * RATE) / rate));
	const offline = new OfflineAudioContext(1, n, RATE);
	const source = offline.createBufferSource();
	const buffer = offline.createBuffer(1, pcm.length, rate);
	buffer.getChannelData(0).set(pcm);
	source.buffer = buffer;
	source.connect(offline.destination);
	source.start();
	const audio = await guarded(offline.startRendering(), signal);
	return audio.getChannelData(0);
}
function copy(b: AllowSharedBufferSource): Bytes {
	return ArrayBuffer.isView(b)
		? new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice()
		: new Uint8Array(b).slice();
}
function packet(
	track: Track,
	chunk: EncodedAudioChunk | EncodedVideoChunk,
	config?: AllowSharedBufferSource,
) {
	if (config) track.config = copy(config);
	const bytes = new Uint8Array(chunk.byteLength);
	chunk.copyTo(bytes);
	track.packets.push({ bytes, key: chunk.type === 'key' });
}

async function encode(
	input: MovieInput,
	pcm: Float32Array,
	format: Format,
	report: Progress,
	signal: AbortSignal,
) {
	const { side, paint } = input;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = side;
	const ctx = canvas.getContext('2d', { alpha: false });
	if (!ctx) throw Error('Canvas drawing is unavailable.');
	const audio: Track = { packets: [] },
		video: Track = { packets: [] };
	const config = settings(format, side);
	const videoConfig = await chooseVideo(config.video);
	check(signal);
	let error: Error | undefined;
	const fail = (e: Error) => {
		error = e;
	};
	let a: AudioEncoder | undefined, v: VideoEncoder | undefined;
	const ensure = () => {
		check(signal);
		if (error) throw error;
	};
	const yieldTurn = () => new Promise<void>((ok) => setTimeout(ok, 0));
	// Bound queued frame memory, keep the cancel button responsive, and never
	// use the screen's refresh rate as the presentation clock.
	async function drain(encoder: AudioEncoder | VideoEncoder, limit: number) {
		const deadline = performance.now() + 30000;
		while (encoder.encodeQueueSize > limit) {
			ensure();
			if (performance.now() > deadline) throw Error('The encoder stalled.');
			await yieldTurn();
		}
	}
	try {
		a = new AudioEncoder({
			error: fail,
			output: (c, m) => packet(audio, c, m?.decoderConfig?.description),
		});
		a.configure(config.audio);
		const block = format === 'mp4' ? 1024 : 960;
		const data = new Float32Array(block);
		// A few encoders mute the first input buffer. Prime with one silent
		// block. AAC drops its silent packet and Opus includes it in pre-skip.
		for (let i = -block; i < pcm.length; i += block) {
			ensure();
			data.fill(0);
			if (i >= 0) data.set(pcm.subarray(i, i + block));
			const frame = new AudioData({
				numberOfChannels: 1,
				numberOfFrames: block,
				format: 'f32',
				sampleRate: RATE,
				timestamp: Math.round(((i + block) * 1e6) / RATE),
				data,
			});
			try {
				a.encode(frame);
			} finally {
				frame.close();
			}
			if (a.encodeQueueSize > 32) await drain(a, 12);
		}
		await guarded(a.flush(), signal);
		ensure();
		a.close();
		if (format === 'mp4') audio.packets.shift();
		if (!audio.packets.length) throw Error('Could not encode audio.');
		v = new VideoEncoder({
			error: fail,
			output: (c, m) => {
				if (Math.abs(c.timestamp - (video.packets.length * 1e6) / FPS) > 3)
					fail(Error('Dropped or reordered video frame.'));
				if (m?.decoderConfig?.colorSpace) video.color = m.decoderConfig.colorSpace;
				packet(video, c, m?.decoderConfig?.description);
			},
		});
		v.configure(videoConfig);
		const frames = Math.ceil((pcm.length * FPS) / RATE);
		const name = format === 'mp4' ? 'MP4' : 'WebM';
		let lastYield = performance.now();
		for (let i = 0; i < frames; i++) {
			ensure();
			const seconds = i / FPS;
			ctx.save();
			ctx.beginPath();
			try {
				paint(ctx, seconds);
			} catch (cause) {
				throw new PaintFailure('Could not draw the movie.', { cause });
			} finally {
				ctx.restore();
			}
			check(signal);
			const stamp = Math.round(seconds * 1e6);
			const end = Math.round(Math.min((i + 1) / FPS, pcm.length / RATE) * 1e6);
			const frame = new VideoFrame(canvas, { timestamp: stamp, duration: end - stamp });
			try {
				v.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
			} finally {
				frame.close();
			}
			if (v.encodeQueueSize > 3) await drain(v, 2);
			if (i === 0 || performance.now() - lastYield > 50) {
				report('Rendering ' + name, 0.08 + (0.87 * (i + 1)) / frames);
				await yieldTurn();
				lastYield = performance.now();
			}
		}
		await guarded(v.flush(), signal);
		ensure();
		if (video.packets.length !== frames || !video.packets[0]?.key)
			throw Error('Incomplete video track.');
		report('Finishing ' + name, 0.97);
		check(signal);
		return (format === 'mp4' ? mp4 : webm)({ video, audio, side, length: pcm.length });
	} finally {
		if (a && a.state !== 'closed') a.close();
		if (v && v.state !== 'closed') v.close();
		canvas.width = canvas.height = 1;
	}
}
export async function renderMovie(
	input: MovieInput,
	report: Progress,
	signal: AbortSignal,
): Promise<Blob> {
	check(signal);
	const { pcm, rate, side } = input;
	if (!pcm.length || !Number.isInteger(rate) || rate < 8000 || rate > 96000)
		throw Error('Choose a nonempty mono recording.');
	if (!Number.isInteger(side) || side < 2 || side > 1080 || side % 2)
		throw Error('Choose an even movie width up to 1080 pixels.');
	const choices = await formats(side);
	check(signal);
	if (!choices.length) throw Error('Video encoding is unavailable in this browser.');
	report('Preparing audio', 0.01);
	const data = await samples(input, signal);
	let cause;
	for (const f of choices) {
		check(signal);
		try {
			const blob = await encode(input, data, f, report, signal);
			check(signal);
			report('Movie ready', 1);
			return blob;
		} catch (e) {
			check(signal);
			if (e instanceof PaintFailure) throw e.cause;
			cause = e;
		}
	}
	throw new Error('This browser could not finish the movie.', { cause });
}
