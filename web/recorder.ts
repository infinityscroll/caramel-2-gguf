import { $, button, icon, input, dialog, wav, describe, from64 } from './common';
const rate = 16000;
const seconds = (n: number) => (n / rate).toFixed(1) + ' s';
const audio = $<HTMLAudioElement>('preview');
const example = '__CAPTAIN__';
const sheet = dialog('capture');
type Handler = (name: string, pcm: Float32Array) => void;

export function recorder(start: Handler) {
	const name = input('name'),
		agree = input('agree'),
		file = input('clip'),
		left = input('from'),
		right = input('to');
	let revision = 0,
		pcm: Float32Array | undefined,
		a = 0,
		b = 0,
		url = '',
		stream: MediaStream | undefined;
	let device: MediaRecorder | undefined,
		clock = 0,
		synthetic = false,
		busy = false;
	const canRecord =
		typeof navigator.mediaDevices?.getUserMedia === 'function' &&
		typeof window.MediaRecorder === 'function';
	function valid() {
		const ok =
			/^[a-z][a-z0-9_-]{0,23}$/.test(name.value) &&
			!['ada', 'emil', 'sage', 'reference'].includes(name.value);
		const permitted = synthetic || agree.checked;
		button('build').disabled = !pcm || !ok || !permitted || busy || !!device;
		if (!ok)
			$('clipError').textContent =
				'Choose a new name. Use lowercase letters, digits, _ or - and start with a letter.';
		name.setAttribute('aria-invalid', String(!ok));
		$('fixture').hidden = !synthetic;
		agree.parentElement!.hidden = synthetic;
		$('sample').hidden = synthetic;
		button('sample').disabled = button('choose').disabled = busy || !!device;
		button('record').disabled = !canRecord || busy;
		if (!canRecord)
			button('record').title = 'Recording unavailable in this browser. Open an audio file instead.';
		return !button('build').disabled;
	}
	name.oninput = () => {
		$('clipError').textContent = '';
		valid();
	};
	agree.onchange = () => valid();
	function release() {
		audio.pause();
		audio.removeAttribute('src');
		audio.hidden = true;
		if (url) URL.revokeObjectURL(url);
		url = '';
	}
	function show() {
		release();
		if (!pcm) return;
		url = URL.createObjectURL(wav(pcm.subarray(a, b), rate));
		audio.src = url;
		audio.hidden = false;
		$('duration').textContent = seconds(b - a);
		$('left').textContent = seconds(a);
		$('right').textContent = seconds(b);
		left.value = String(a / rate);
		right.value = String(b / rate);
	}
	left.oninput = () => {
		if (!pcm) return;
		a = Math.max(0, Math.min(pcm.length - 2 * rate, Math.round(+left.value * rate)));
		b = Math.min(pcm.length, Math.max(a + 2 * rate, Math.min(a + 12 * rate, b)));
		show();
	};
	right.oninput = () => {
		if (!pcm) return;
		b = Math.min(pcm.length, Math.max(2 * rate, Math.round(+right.value * rate)));
		a = Math.max(0, Math.min(b - 2 * rate, Math.max(a, b - 12 * rate)));
		show();
	};
	function clear() {
		release();
		pcm?.fill(0);
		pcm = undefined;
		synthetic = false;
		agree.checked = false;
		file.value = '';
		$('trim').hidden = true;
		$('suggestion').hidden = false;
		$('clipName').textContent = canRecord ? 'Ready to record' : 'Choose a recording';
		$('duration').textContent = '0.0 s';
		$('clipError').textContent = '';
	}
	async function read(blob: Blob, filename: string, demo = false) {
		const current = ++revision;
		const wasDemo = synthetic;
		clear();
		busy = true;
		valid();
		try {
			if (!blob.size || blob.size > 48 * 1024 * 1024) throw Error('Choose an audio file up to 48 MB.');
			const ctx = new OfflineAudioContext(1, 1, rate);
			const source = await ctx.decodeAudioData(await blob.arrayBuffer());
			if (revision !== current) return;
			if (source.sampleRate !== rate || source.length < 2 * rate || source.length > 120 * rate)
				throw Error('Choose 2–120 seconds of audio. Trim it to 12 seconds or less here.');
			const mono = new Float32Array(source.length);
			for (let i = 0; i < source.numberOfChannels; i++) {
				const ch = source.getChannelData(i);
				for (let j = 0; j < mono.length; j++) mono[j] += ch[j] / source.numberOfChannels;
			}
			let power = 0;
			for (const v of mono) {
				if (!Number.isFinite(v) || Math.abs(v) > 4) throw Error('Invalid audio samples. Try a PCM WAV.');
				power += v * v;
			}
			if (power < 1e-7 * mono.length) throw Error('That recording sounds silent. Try a clearer one.');
			pcm = mono;
			synthetic = demo;
			if (demo) name.value = 'captain';
			else if (wasDemo || name.value === 'captain') name.value = 'pilot';
			a = 0;
			b = Math.min(mono.length, 12 * rate);
			left.max = String(mono.length / rate - 2);
			right.max = String(mono.length / rate);
			right.min = '2';
			$('trim').hidden = demo || mono.length < 2.1 * rate;
			$('suggestion').hidden = true;
			$('clipName').textContent = filename;
			show();
		} catch (e) {
			if (revision === current)
				$('clipError').textContent =
					e instanceof DOMException ? 'Could not read that audio. Try a PCM WAV.' : describe(e);
		} finally {
			if (revision === current) {
				busy = false;
				valid();
			}
		}
	}
	button('choose').onclick = () => file.click();
	file.onchange = () => {
		const f = file.files?.[0];
		if (f) void read(f, f.name);
	};
	button('sample').onclick = () =>
		void read(new Blob([from64(example) as BlobPart]), 'Captain · synthetic example', true);
	function stop() {
		clearInterval(clock);
		if (device?.state === 'recording') device.stop();
		stream?.getTracks().forEach((track) => track.stop());
		stream = undefined;
		device = undefined;
		icon('record', 'mic');
		button('record').querySelector('span')!.textContent = 'Record';
		button('record').classList.remove('live');
	}
	button('record').onclick = async () => {
		if (device) {
			stop();
			return;
		}
		const current = ++revision;
		clear();
		busy = true;
		valid();
		try {
			const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
			if (current !== revision) {
				mic.getTracks().forEach((t) => t.stop());
				return;
			}
			stream = mic;
			const recorder = new MediaRecorder(mic);
			device = recorder;
			const parts: Blob[] = [];
			recorder.ondataavailable = (e) => {
				if (e.data.size) parts.push(e.data);
			};
			recorder.onerror = () => {
				if (current === revision) {
					revision++;
					stop();
					busy = false;
					$('clipError').textContent = 'Recording stopped. Open an audio file instead.';
					valid();
				}
			};
			recorder.onstop = () => {
				if (current !== revision) return;
				stop();
				void read(new Blob(parts, { type: recorder.mimeType || parts[0]?.type }), 'Microphone');
			};
			recorder.start();
			busy = false;
			valid();
			const t = performance.now();
			button('record').classList.add('live');
			button('record').querySelector('span')!.textContent = 'Stop';
			icon('record', 'stop');
			$('clipName').textContent = 'Recording';
			clock = window.setInterval(() => {
				const seconds = (performance.now() - t) / 1000;
				$('duration').textContent = seconds.toFixed(1) + ' s';
				if (seconds >= 12) stop();
			}, 90);
		} catch {
			if (current !== revision) return;
			stop();
			busy = false;
			$('clipError').textContent = 'Microphone unavailable. Open a recording or use the sample.';
			valid();
		}
	};
	const cancel = () => {
		revision++;
		stop();
		clear();
		busy = false;
	};
	sheet.addEventListener('close', cancel);
	window.addEventListener('pagehide', cancel);
	button('build').onclick = () => {
		if (!pcm || !valid()) return;
		const signal = pcm.slice(a, b);
		let power = 0;
		for (const v of signal) power += v * v;
		if (power < 1e-7 * signal.length) {
			$('clipError').textContent = 'Choose a louder section of the recording.';
			return;
		}
		sheet.close();
		start(name.value, signal);
	};
	return (replacing: boolean) => {
		cancel();
		name.value = 'pilot';
		$('replace').hidden = !replacing;
		valid();
		sheet.showModal();
	};
}
