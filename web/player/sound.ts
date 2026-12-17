/** Resume in the click handler for mobile browsers. Start Caramel playback
 * once 640 ms has arrived, unless generation is falling behind real time. */
export class Player {
	private ctx?: AudioContext;
	private sources = new Set<AudioBufferSourceNode>();
	private analyser?: AnalyserNode;
	private frame = 0;
	private queue: Float32Array[] = [];
	private start = 0;
	private end = 0;
	private mode: 'wait' | 'live' | 'buffer' = 'wait';
	private complete?: () => void;
	private origin = 0;
	private level: (openness: number, seconds: number) => void;
	constructor(level: (openness: number, seconds: number) => void) {
		this.level = level;
	}
	async unlock() {
		const ctx = (this.ctx ??= new AudioContext());
		if (!this.analyser) {
			this.analyser = ctx.createAnalyser();
			this.analyser.fftSize = 1024;
			this.analyser.connect(ctx.destination);
		}
		if (ctx.state !== 'running') await ctx.resume();
		if (ctx.state !== 'running') throw Error('Allow sound for this page, then try again.');
	}
	stop() {
		cancelAnimationFrame(this.frame);
		this.frame = 0;
		for (const node of this.sources) {
			node.onended = null;
			node.stop();
			node.disconnect();
		}
		this.sources.clear();
		this.level(0, -1);
		this.queue = [];
		this.end = this.start = 0;
		this.mode = 'wait';
		this.complete = undefined;
	}
	private animate() {
		const values = new Float32Array(1024);
		let now = -99;
		const next = (t: number) => {
			this.frame = requestAnimationFrame(next);
			if (t - now < 60) return;
			now = t;
			this.analyser!.getFloatTimeDomainData(values);
			let sum = 0;
			for (const v of values) sum += v * v;
			const shape = Math.min(3, Math.floor((sum / values.length) ** 0.33 * 10 + 0.35));
			this.level(shape, this.ctx!.currentTime - this.origin);
		};
		this.frame = requestAnimationFrame(next);
	}
	private add(pcm: Float32Array, rate: number) {
		const ctx = this.ctx!;
		const buffer = ctx.createBuffer(1, pcm.length, rate);
		buffer.getChannelData(0).set(pcm);
		const source = ctx.createBufferSource();
		source.buffer = buffer;
		source.connect(this.analyser!);
		this.sources.add(source);
		const at = Math.max(this.end, ctx.currentTime + 0.008);
		if (!this.end) this.origin = at;
		this.end = at + buffer.duration;
		source.onended = () => {
			this.sources.delete(source);
			source.disconnect();
			if (!this.sources.size && this.complete) {
				const done = this.complete;
				this.stop();
				done();
			}
		};
		source.start(at);
		if (!this.frame) this.animate();
	}
	stream(pcm: Float32Array) {
		if (this.mode === 'buffer') return false;
		if (this.mode === 'live') {
			this.add(pcm, 48000);
			return true;
		}
		if (!this.queue.length) this.start = performance.now();
		this.queue.push(pcm);
		if (this.queue.length === 4) {
			if (performance.now() - this.start > 430) {
				this.mode = 'buffer';
				this.queue = [];
				return false;
			}
			this.mode = 'live';
			for (const a of this.queue) this.add(a, 48000);
			this.queue = [];
			return true;
		}
		return false;
	}
	play(pcm: Float32Array, rate: number, done: () => void) {
		this.complete = done;
		if (this.mode !== 'live') this.add(pcm, rate);
		else if (!this.sources.size) {
			this.stop();
			done();
		}
	}
}
