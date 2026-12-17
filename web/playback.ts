import { $, input, button, icon, wav } from './common';

const RATE = 48000;
const seek = input('seek'),
	scope = $<HTMLCanvasElement>('scope'),
	ctx = scope.getContext('2d')!;
const replay = button('replay'),
	save = $<HTMLAnchorElement>('wav');
const fmt = (v: number) => v.toFixed(2) + ' s';

function draw(pcm: Float32Array | undefined, position = 0) {
	const w = scope.clientWidth,
		h = scope.clientHeight;
	if (!w || !h) return;
	const s = window.devicePixelRatio || 1;
	if (scope.width !== Math.round(s * w) || scope.height !== Math.round(s * h)) {
		scope.width = Math.round(s * w);
		scope.height = Math.round(s * h);
	}
	ctx.setTransform(s, 0, 0, s, 0, 0);
	ctx.clearRect(0, 0, w, h);
	const n = Math.max(10, Math.round(w / 4)),
		step = w / n;
	for (let i = 0; i < n; i++) {
		const t = i / n;
		let level = 0;
		if (pcm) {
			const from = Math.floor(t * pcm.length),
				to = Math.floor(((i + 1) * pcm.length) / n);
			for (let j = from; j < to; j++) level = Math.max(level, Math.abs(pcm[j]));
			level = Math.min(1, Math.pow(level, 0.72));
		} else {
			// A standby pattern only. Once there are samples each column shows
			// the peak of its own interval.
			for (const [offset, width] of [
				[0.095, 0.04],
				[0.184, 0.018],
				[0.295, 0.042],
				[0.385, 0.026],
				[0.48, 0.035],
				[0.59, 0.015],
				[0.705, 0.047],
				[0.87, 0.038],
				[0.934, 0.012],
			]) {
				level +=
					Math.exp(-((t - offset) ** 2) / (width * width)) *
					(0.58 + 0.22 * Math.cos(t * 540) + 0.1 * Math.cos(t * 99));
			}
			level *= 0.86;
		}
		const b = Math.max(2, level * (h - 4));
		ctx.fillStyle = pcm ? (position <= 0 || t <= position ? '#ff733e' : '#6d5546') : '#ff733e';
		ctx.fillRect(Math.round(i * step + 1), Math.round((h - b) / 2), 2, Math.ceil(b));
	}
	if (position > 0 && position < 1) {
		ctx.fillStyle = '#ffdfc4';
		ctx.fillRect(Math.floor(position * w), 0, 1.5, h);
	}
}

export function deck() {
	const audio = new Audio();
	let active: AudioContext | undefined,
		frames = 0,
		head = 0,
		first = 0,
		tail = 0;
	let playing = new Set<AudioBufferSourceNode>();
	let status = 'Ready';
	let history: Float32Array | undefined,
		last = '',
		ticker = 0;
	let queue: Float32Array[] = [],
		mode: 'wait' | 'buffer' | 'stream' = 'wait';
	let generated = false,
		preview = new Float32Array(7680 * 20);
	const message = (s: string) => {
		$('message').textContent = s;
	};
	function setReplay(on: boolean) {
		replay.title = on ? 'Pause' : 'Replay';
		replay.setAttribute('aria-label', replay.title);
		icon('replay', on ? 'pause' : 'repeat');
	}
	function paint() {
		if (!history) return draw(undefined);
		const time = playing.size && active ? Math.max(0, active.currentTime - head) : audio.currentTime;
		const seconds = history.length / RATE;
		const p = Math.min(1, time / seconds);
		seek.value = String(Math.round(p * 1000));
		$('time').textContent = fmt(seconds);
		draw(history, p);
		if ((playing.size || !audio.paused) && !audio.ended) ticker = requestAnimationFrame(paint);
	}
	function endLive() {
		for (const n of playing) {
			n.onended = null;
			n.stop();
			n.disconnect();
		}
		playing.clear();
		head = tail = 0;
	}
	function release() {
		cancelAnimationFrame(ticker);
		endLive();
		audio.pause();
		queue = [];
		setReplay(false);
	}
	function pause() {
		release();
		paint();
		if (history) message(status);
	}
	function discard() {
		release();
		if (last) URL.revokeObjectURL(last);
		last = '';
		audio.removeAttribute('src');
		audio.load();
		save.removeAttribute('href');
		save.setAttribute('aria-disabled', 'true');
		replay.disabled = true;
		seek.disabled = true;
		seek.value = '0';
		$('time').textContent = '0.00 s';
		history = undefined;
		draw(undefined);
	}
	function schedule(pcm: Float32Array) {
		if (!active) return;
		const node = active.createBufferSource(),
			buffer = active.createBuffer(1, pcm.length, RATE);
		const dst = buffer.getChannelData(0);
		for (let i = 0; i < dst.length; i++) dst[i] = Math.tanh(pcm[i] * 1.24);
		node.buffer = buffer;
		node.connect(active.destination);
		playing.add(node);
		if (!tail || tail < active.currentTime) tail = active.currentTime + 0.042;
		if (!head) head = tail;
		node.onended = () => {
			node.disconnect();
			playing.delete(node);
			if (generated && !playing.size) {
				message(status);
				setReplay(false);
				cancelAnimationFrame(ticker);
				draw(history, 1);
				seek.value = '1000';
			}
		};
		node.start(tail);
		tail += buffer.duration;
	}
	function start() {
		discard();
		generated = false;
		mode = 'wait';
		frames = 0;
		first = 0;
		preview.fill(0);
		try {
			active ??= new AudioContext({ sampleRate: RATE });
			if (active.state !== 'running')
				void active.resume().catch(() => {
					mode = 'buffer';
				});
		} catch {
			mode = 'buffer';
		}
		message('Generating speech');
	}
	function feed(pcm: Float32Array) {
		const now = performance.now();
		if (!frames) first = now;
		frames++;
		if (mode === 'wait') {
			queue.push(pcm);
			if (queue.length >= 3) {
				// Start with a 480 ms runway only if the last two patches arrived
				// faster than playback. Slower devices hear the completed render.
				if (active?.state === 'running' && now - first < 294) {
					mode = 'stream';
					queue.forEach(schedule);
					message('Speaking');
				} else mode = 'buffer';
				queue = [];
			}
		} else if (mode === 'stream') schedule(pcm);
		preview.copyWithin(0, pcm.length);
		preview.set(pcm, preview.length - pcm.length);
		$('time').textContent = fmt(0.16 * frames);
		draw(preview);
	}
	async function play() {
		if (!history) return;
		try {
			if (audio.ended || audio.currentTime >= history.length / RATE) audio.currentTime = 0;
			await audio.play();
		} catch {
			message('Press Replay to listen');
		}
	}
	function keep(pcm: Float32Array, name: string, ms: number) {
		generated = true;
		history = pcm;
		status = name + ' · ' + (pcm.length / RATE / (ms / 1000)).toFixed(2) + '× real time';
		last = URL.createObjectURL(wav(pcm));
		audio.src = last;
		save.href = last;
		save.download = 'Caramel-' + name.toLowerCase() + '.wav';
		save.removeAttribute('aria-disabled');
		replay.disabled = false;
		seek.disabled = false;
		cancelAnimationFrame(ticker);
		paint();
		if (mode === 'stream') {
			if (playing.size) setReplay(true);
			else message(status);
		} else void play();
	}
	audio.onplay = () => {
		setReplay(true);
		message('Playing');
		cancelAnimationFrame(ticker);
		paint();
	};
	audio.onpause = () => {
		if (!history || !audio.paused) return;
		setReplay(false);
		message(status);
		cancelAnimationFrame(ticker);
		paint();
	};
	audio.onended = () => {
		if (!history) return;
		setReplay(false);
		message(status);
		draw(history, 1);
		seek.value = '1000';
	};
	seek.oninput = () => {
		if (!history) return;
		const resume = !!playing.size;
		if (resume) endLive();
		audio.currentTime = ((Number(seek.value) / 1000) * history.length) / RATE;
		cancelAnimationFrame(ticker);
		paint();
		if (resume) void play();
	};
	replay.onclick = () => {
		if (playing.size && active) {
			const p = Math.max(0, active.currentTime - head);
			endLive();
			audio.currentTime = p;
			pause();
			return;
		}
		if (audio.paused) void play();
		else audio.pause();
	};
	new ResizeObserver(() => {
		cancelAnimationFrame(ticker);
		paint();
	}).observe(scope);
	window.addEventListener('pagehide', release);
	return { start, feed, keep, pause, release, discard, message };
}
