import { meter } from './meter.mjs';
import { wavHeader } from './audio.mjs';
import { ask } from './source.mjs';

const $ = (id) => document.getElementById(id);
const local = document.documentElement.dataset.mode === 'socket';
const offline =
	!local && 'serviceWorker' in navigator
		? navigator.serviceWorker
				.register(new URL('../sw.js', import.meta.url))
				.then(() => navigator.serviceWorker.ready)
				.then((registration) => registration.active)
				.catch(() => null)
		: null;
const wave = meter($('wave'));
const titles = { natural: 'KittenTTS 2 Nano', instant: 'Instant', caramel: 'Caramel-2' };
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const nameOf = (engine, voice) => cap(voice) + ' · ' + titles[engine];
const examples = [
	$('script').value,
	'Welcome aboard. There is a seat by the window. Look to your left and you might see the first light over the mountains.',
	'Wait a second. Who taught this picture to talk? I was just sitting in the downloads folder, minding my own business.',
];
const drafts = {
	sample: examples[0],
	type: '',
	chat: 'Give me a short welcome announcement for a night train to Paris. Start with “Welcome aboard.”',
};
const openings = [
	['One morning, the picture on the wall began to talk.', 42],
	['There was once a little robot who wanted to sing.', 123],
	['Lily opened the door and saw a giant red balloon.', 125],
	['On the night before her birthday, Mia heard a knock on the window.', 126],
];
drafts.story = openings[0][0];
let opening = 0,
	writer,
	stories = 0;
const modes = Object.keys(drafts);
const hint = (msg) => ($('hint').textContent = msg);
const state = (msg) => ($('state').textContent = msg);
const seconds = (s) => s.toFixed(2) + ' s';
const ms = (t) => (t < 1000 ? Math.round(t) + ' ms' : seconds(t / 1000));
const now = () => performance.now();
const delay = (t) => new Promise((resolve) => setTimeout(resolve, t));
const options = new Map();
let mode = 'sample',
	example = 0,
	engine,
	client,
	active,
	ctx,
	cardReader,
	download;
let connected = false,
	answer = false,
	selecting = false;

function showVoice() {
	const { engine: kind, voice, image } = engine;
	const size = local
		? ''
		: kind === 'caramel'
			? ' · 649 MB · WebGPU'
			: kind === 'instant'
				? ' · CPU'
				: image
					? ' · PNG + runtime'
					: ' · 13 MB · CPU';
	$('model').textContent = nameOf(kind, voice) + size;
	$('rate').textContent = (kind === 'caramel' ? 48 : 24) + ' kHz';
}
function help() {
	if (mode === 'story')
		hint(
			local
				? 'A local language model writes the story. Speech returns over the local WebSocket.'
				: 'Two models run locally. The first story adds a 24.4 MB download. You can interrupt at any time.',
		);
	else if (mode === 'type')
		hint('Start, then type. A space after punctuation sends a phrase. Press Enter to flush.');
	else if (mode === 'chat')
		hint('Your prompt goes to the local chat model on port ' + client.chat.port + '.');
	else
		hint(
			'The text stream is paced. ' +
				(local
					? 'Speech returns through the local WebSocket.'
					: 'Speech is generated in this tab. Drop a voice PNG to switch.'),
		);
}
function buttons() {
	const busy = !!active;
	document.body.toggleAttribute('data-busy', busy);
	for (const key of modes) {
		$(key).disabled = busy;
		$(key).setAttribute('aria-pressed', String(mode === key));
	}
	for (const k of ['voice', 'reset', 'upload', 'speed']) $(k).disabled = busy || selecting;
	$('run').disabled = !connected || selecting || (busy && !(mode === 'type' && active.listening));
	$('go').textContent = busy
		? active.loading
			? 'Preparing…'
			: active.listening
				? 'Finish text'
				: 'Streaming…'
		: mode === 'type'
			? 'Start typing'
			: mode === 'chat'
				? 'Ask out loud'
				: mode === 'story'
					? answer
						? 'New ending'
						: 'Tell a story'
					: 'Start stream';
	$('stop').disabled = !busy;
	$('script').readOnly = busy && !active.listening && !(mode === 'type' && active.loading);
	$('speed').hidden = mode !== 'sample';
	$('speedLabel').textContent =
		mode === 'story'
			? 'TinyStories · 30M'
			: mode === 'sample'
				? 'Input speed'
				: mode === 'type'
					? 'Enter sends a phrase'
					: client?.chat?.model && client.chat.model !== 'local'
						? client.chat.model
						: 'Local LLM';
	$('reset').textContent =
		mode === 'story'
			? answer
				? 'Edit opening'
				: 'New opening ↻'
			: mode === 'sample'
				? 'New line ↻'
				: mode === 'type'
					? 'Clear'
					: 'Edit prompt';
}
function editor() {
	answer = false;
	$('script').hidden = false;
	$('transcript').hidden = true;
	$('received').textContent = mode === 'story' ? 'OPENING' : mode === 'chat' ? 'PROMPT' : 'EDITABLE';
}
function setMode(key) {
	drafts[mode] = $('script').value;
	mode = key;
	$('script').maxLength = mode === 'story' ? 160 : 800;
	$('intro').textContent =
		mode === 'story'
			? 'Write the opening. A tiny language model writes the rest while the voice reads aloud.'
			: mode === 'chat'
				? 'Ask your local language model a question. Hear the answer as the text arrives.'
				: mode === 'type'
					? 'Type a line and keep going. Press Enter to speak an unfinished phrase.'
					: 'Feed text a few characters at a time. Listen as the rest comes in.';
	$('script').value = drafts[key];
	$('script').placeholder =
		key === 'type' ? 'Press Start typing, then write here…' : 'Enter a line in English…';
	editor();
	buttons();
	help();
}
for (const key of modes) $(key).onclick = () => setMode(key);
$('reset').onclick = () => {
	const editing = answer;
	editor();
	if (mode === 'story') {
		if (!editing) {
			opening = (opening + 1) % openings.length;
			$('script').value = openings[opening][0];
			stories = 0;
		}
		buttons();
	}
	if (mode === 'sample') $('script').value = examples[++example % examples.length];
	if (mode === 'type') $('script').value = '';
	$('script').focus();
	if (mode === 'chat' || mode === 'story') $('script').select();
};
function clearDownload() {
	if (download) URL.revokeObjectURL(download);
	download = null;
	$('save').hidden = true;
	$('save').removeAttribute('href');
}
function save(run) {
	if (!run.samples) return;
	const blob = new Blob([wavHeader(run.rate, run.samples * 2), ...run.data], { type: 'audio/wav' });
	download = URL.createObjectURL(blob);
	$('save').href = download;
	$('save').hidden = false;
}

function update(run) {
	if (active !== run) return;
	run.refill?.();
	const play = Math.max(0, Math.min(run.samples / run.rate, ctx.currentTime - run.audioStart));
	const pad = (n) => String(n).padStart(2, '0');
	$('clock').textContent =
		pad(Math.floor(play / 60)) + ':' + pad(Math.floor(play % 60)) + '.' + (Math.floor(play * 10) % 10);
	wave.position(run.samples ? (play * run.rate) / run.samples : 0);
	if (run.done && run.sources.size === 0) {
		complete(run);
		return;
	}
	run.raf = requestAnimationFrame(() => update(run));
}
function audio(pcm) {
	const run = active;
	if (!run || run.loading || run.done) return;
	const stamp = now();
	const { rate } = run;
	const raw = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
	const buffer = ctx.createBuffer(1, pcm.length / 2, rate);
	const values = buffer.getChannelData(0);
	for (let i = 0; i < values.length; i++) values[i] = raw.getInt16(i * 2, true) / 32768;
	const source = ctx.createBufferSource();
	source.connect(ctx.destination);
	if (run.next <= ctx.currentTime) run.next = ctx.currentTime + 0.1;
	if (!run.samples) {
		run.first = stamp - run.start;
		$('first').textContent = ms(run.first);
		run.audioStart = run.next;
		state('Speaking');
		run.raf = requestAnimationFrame(() => update(run));
	}
	run.sources.add(source);
	source.onended = () => {
		source.disconnect();
		run.sources.delete(source);
		run.refill?.();
	};
	// Firefox detaches the channel view when assigned to a source.
	run.samples += buffer.length;
	run.data.push(pcm);
	wave.add(values, rate);
	source.buffer = buffer;
	source.start(run.next);
	run.next += buffer.duration;
	run.started = run.seq;
	run.refill?.();
	$('duration').textContent = seconds(run.samples / rate);
}
function event(msg) {
	const run = active;
	if (!run || run.loading) return;
	if (msg.type === 'phrase') {
		run.seq = msg.seq;
		if (!run.samples) state('Generating');
	}
	if (msg.type === 'done') {
		run.done = true;
		if (!run.samples) stop('No speech generated. Try a few English words.');
	}
}
function complete(run) {
	if (active !== run) return;
	active = null;
	cancelAnimationFrame(run.raf);
	state('Complete');
	wave.position(1);
	if (!answer) editor();
	save(run);
	const early = run.last - run.first;
	hint(
		early > 0
			? 'First audio arrived ' + ms(early) + ' before the last text fragment.'
			: 'First audio arrived ' +
					ms(-early) +
					' after the last text fragment. Try a longer line or a slower stream.',
	);
	buttons();
}
function stop(message) {
	const run = active;
	if (!run) return;
	active = null;
	cancelAnimationFrame(run.raf);
	run.controller.abort();
	run.refill?.();
	if (run.writing) {
		writer?.close();
		writer = null;
	}
	for (const node of run.sources) {
		node.onended = null;
		node.stop();
		node.disconnect();
	}
	if (!run.loading && !run.done) client?.receive({ cancel: true });
	$('transcript').hidden = true;
	editor();
	state(message ? 'Stopped' : 'Interrupted');
	hint(message || 'Playback stopped. You can start another reply immediately.');
	buttons();
}
function fail(message) {
	if (active) stop(message);
	else {
		state('Unavailable');
		hint(message);
	}
}
$('stop').onclick = () => stop();
document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && active) stop();
});
function sendText(run, text) {
	if (!text || active !== run) return;
	run.start ??= now();
	run.last = now() - run.start;
	run.sent += text;
	$('received').textContent = run.sent.length + ' CHARS';
	if (mode !== 'type') {
		$('ink').textContent = run.sent;
		$('rest').textContent = mode === 'sample' ? run.script.slice(run.sent.length) : '';
		const y =
			$('cursor').getBoundingClientRect().bottom - $('transcript').getBoundingClientRect().bottom;
		if (y > 0) $('transcript').scrollTop += y + 30;
	}
	client.receive({ text });
}
function end(run) {
	if (active !== run) return;
	if (!run.sent.trim()) {
		stop('Enter a line of text first.');
		return;
	}
	run.listening = false;
	$('last').textContent = ms(run.last);
	$('cursor').hidden = true;
	if (!run.samples) state('Generating');
	client.receive({ end: true });
	buttons();
}
$('script').addEventListener('input', (e) => {
	if (!active?.listening || e.isComposing) return;
	const input = e.target;
	if (!input.value.startsWith(active.sent)) {
		input.value = active.sent;
		hint('Sent words are fixed. Interrupt to make a correction.');
		return;
	}
	sendText(active, input.value.slice(active.sent.length));
});
$('script').addEventListener('keydown', (e) => {
	if (active?.listening && e.key === 'Enter' && !e.isComposing) {
		e.preventDefault();
		if (active.sent.length && !/\s$/.test(active.sent)) {
			$('script').value += ' ';
			sendText(active, ' ');
		}
		client.receive({ flush: true });
	}
});
async function prepare(run) {
	const pending = [];
	const story = mode === 'story' && !writer;
	const both = story && !client && engine.engine !== 'instant';
	const parts = new Map();
	const progress = (key) => (msg) => {
		if (active !== run || !run.loading) return;
		parts.set(key, msg);
		let loaded = 0,
			total = 0;
		for (const part of parts.values()) {
			loaded += part.loaded;
			total += part.total;
		}
		const label = both ? 'Story and voice' : msg.label;
		if (both && parts.size < 2) {
			state('Loading models');
			hint(label + ' · ' + (loaded / 1e6).toFixed(1) + ' MB');
			return;
		}
		const portion = total ? Math.min(100, Math.floor((loaded * 100) / total)) : 0;
		state(portion === 100 ? 'Preparing' : 'Loading · ' + portion + '%');
		hint(label + ' · ' + (loaded / 1e6).toFixed(1) + ' / ' + (total / 1e6).toFixed(1) + ' MB');
	};
	if (story) {
		run.writing = true;
		pending.push(
			import('./story.mjs').then(({ createWriter }) => {
				if (run !== active) return;
				writer = createWriter();
				return writer.load(progress('story'));
			}),
		);
	}
	if (!client) {
		pending.push(
			import('./browser.mjs').then(async ({ openVoice }) => {
				if (run !== active) return;
				const loaded = await openVoice({
					...engine,
					signal: run.controller.signal,
					audio,
					json: event,
					error: fail,
					progress: progress('voice'),
				});
				if (run !== active) return loaded.close();
				client = loaded;
				const preset = $('voice').value === 'png' ? '' : cap(engine.voice);
				const message = { type: 'cache-live', engine: engine.engine, preset };
				offline?.then((worker) => worker?.postMessage(message)).catch(() => {});
			}),
		);
	}
	await Promise.all(pending);
}
async function start() {
	if (active) {
		if (active.listening) end(active);
		return;
	}
	if (!connected) return;
	if (mode !== 'type' && !$('script').value.trim()) {
		hint('Enter a line in English first.');
		return;
	}
	if (mode === 'story' && !/[a-z]/i.test($('script').value)) {
		hint('Give the story a few English words.');
		return;
	}
	const run = (active = {
		controller: new AbortController(),
		script: $('script').value,
		sources: new Set(),
		sent: '',
		loading: true,
		samples: 0,
		data: [],
		next: 0,
		last: 0,
	});
	clearDownload();
	for (const id of ['first', 'last', 'duration']) $(id).textContent = '—';
	$('clock').textContent = '00:00.0';
	wave.start();
	state('Preparing');
	buttons();
	if (mode === 'type') $('script').focus();
	try {
		ctx ??= new AudioContext();
		await ctx.resume();
		if (run !== active) return;
		await prepare(run);
		if (run !== active) return;
		run.rate = client.rate;
		run.loading = false;
		state('Receiving text');
		hint('Press Interrupt or Escape to stop playback and discard queued speech.');
		if (mode === 'type') {
			run.listening = true;
			run.script = $('script').value;
			buttons();
			$('script').focus();
			$('script').setSelectionRange(run.script.length, run.script.length);
			sendText(run, run.script);
			return;
		}
		$('ink').textContent = '';
		$('rest').textContent = '';
		$('script').hidden = true;
		$('cursor').hidden = false;
		$('transcript').hidden = false;
		$('transcript').scrollTop = 0;
		answer = mode === 'chat' || mode === 'story';
		buttons();
		if (mode === 'story') {
			run.writing = true;
			state('Writing');
			hint('The writer waits for room in the audio queue before it continues.');
			const prompt = run.script.trim();
			const seed =
				stories++ === 0 ? openings[opening][1] : crypto.getRandomValues(new Uint32Array(1))[0];
			sendText(run, prompt);
			const add = (piece) => sendText(run, piece);
			let more = await writer.start(prompt, seed, add),
				sentence = 0;
			while (more && active === run) {
				client.receive({ flush: true });
				if (active !== run) return;
				sentence++;
				await new Promise((resolve) => {
					run.refill = () => {
						if (active !== run || (run.started >= sentence && run.next - ctx.currentTime <= 2.5)) {
							run.refill = null;
							resolve();
						}
					};
					run.refill();
				});
				if (run !== active) return;
				more = await writer.next(add);
			}
			run.writing = false;
		} else if (answer) {
			state('Waiting for LLM');
			for await (const piece of ask(client.chat, run.script, run.controller.signal)) {
				if (active !== run) return;
				if (!run.sent) state('Receiving text');
				sendText(run, piece);
			}
		} else {
			const pace = Number($('speed').value);
			const pieces = run.script.match(/[\s\S]{1,3}/gu);
			for (const [i, piece] of pieces.entries()) {
				if (i) await delay(3000 / pace);
				if (active !== run) return;
				sendText(run, piece);
			}
		}
		end(run);
	} catch (e) {
		if (active === run)
			stop(
				mode === 'chat' && e.name === 'TypeError'
					? 'Check the local LLM port and allowed origins.'
					: e.message,
			);
	}
}
$('run').onclick = start;

function option(key, data, label) {
	options.set(key, data);
	$('voice').add(new Option(label, key));
}
async function connect(voice) {
	const url = new URL('ws://' + location.host + '/v1/tts');
	if (voice) url.searchParams.set('voice', voice);
	const ws = new WebSocket(url);
	ws.binaryType = 'arraybuffer';
	let ignore = false,
		closed = false,
		ready = false;
	return new Promise((resolve, reject) => {
		ws.onmessage = (e) => {
			if (closed) return;
			if (typeof e.data !== 'string') {
				if (!ignore) audio(new Uint8Array(e.data));
				return;
			}
			const msg = JSON.parse(e.data);
			if (msg.type === 'ready') {
				ready = true;
				resolve({
					...msg,
					rate: msg.sample_rate,
					receive(packet) {
						if (packet.cancel) ignore = true;
						if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(packet));
					},
					close() {
						closed = true;
						ws.close();
					},
				});
			} else if (msg.type === 'cancelled') ignore = false;
			else if (msg.type === 'error') {
				fail(msg.message);
			} else if (!ignore) event(msg);
		};
		ws.onclose = () => {
			if (closed) return;
			const msg = 'Local socket closed. Start the server and reload this page.';
			if (!ready) {
				reject(Error(msg));
				return;
			}
			connected = false;
			fail(msg);
			buttons();
		};
	});
}
async function select() {
	client?.close();
	client = null;
	selecting = true;
	buttons();
	try {
		if (local) {
			client = await connect($('voice').value);
			engine = client;
		} else engine = options.get($('voice').value);
		showVoice();
		connected = true;
		state('Ready');
		help();
		if (!local && engine.engine === 'caramel')
			hint('Starting loads up to 649 MB for Caramel-2. Use a browser with WebGPU.');
	} catch (e) {
		connected = false;
		fail(e.message);
	} finally {
		selecting = false;
		buttons();
	}
}
$('voice').onchange = select;
async function loadFile(file) {
	if (!file || active || local || selecting) return;
	selecting = true;
	buttons();
	try {
		const info = await cardReader(file);
		const old = $('voice').querySelector('option[value="png"]');
		old?.remove();
		option('png', info, cap(info.voice) + ' · PNG');
		$('voice').value = 'png';
		await select();
		if (info.engine !== 'caramel')
			hint('Voice loaded from your PNG. Try a line or switch to live typing.');
	} catch {
		hint('Use a Voice.png card or an original Caramel-2 voice print.');
	} finally {
		selecting = false;
		buttons();
		$('file').value = '';
	}
}
async function boot() {
	$('voice').replaceChildren();
	if (local) {
		$('upload').hidden = true;
		$('home').href = 'https://infinityscroll.github.io/caramel-2-gguf/';
		$('transport').textContent = 'Local WebSocket';
		client = await connect();
		engine = client;
		for (const voice of client.voices) option(voice, null, nameOf(client.engine, voice));
		$('voice').value = client.voice;
		$('chat').hidden = !client.chat;
		$('story').hidden = !client.story;
		$('explain').textContent =
			'This page sends text and receives raw speech through ws://' +
			location.host +
			'/v1/tts. ' +
			(client.chat
				? 'Ask LLM also talks to your chat server on port ' + client.chat.port + '.'
				: 'Start with --llm-port to connect a local chat model.');
	} else {
		$('story').hidden = false;
		$('proof').addEventListener('toggle', () => {
			if ($('proof').open && $('clip')) $('clip').replaceWith($('movie').content.cloneNode(true));
			if (!$('proof').open) $('proof').querySelector('video')?.pause();
		});
		const { voices, readVoice } = await import('./browser.mjs');
		cardReader = readVoice;
		for (const voice of ['otis', ...voices.filter((v) => v !== 'otis')])
			option(voice, { engine: 'natural', voice }, nameOf('natural', voice));
		for (const voice of ['captain', 'ada'])
			option('instant-' + voice, { engine: 'instant', voice }, nameOf('instant', voice));
		option('caramel', { engine: 'caramel', voice: 'captain' }, 'Caramel-2 · 649 MB');
		engine = options.get('otis');
		$('upload').onclick = () => $('file').click();
		$('file').onchange = () => loadFile($('file').files[0]);
		document.addEventListener('dragover', (e) => {
			e.preventDefault();
			if (!active) document.body.classList.add('dragging');
		});
		document.addEventListener('dragleave', (e) => {
			if (!e.relatedTarget) document.body.classList.remove('dragging');
		});
		document.addEventListener('drop', (e) => {
			e.preventDefault();
			document.body.classList.remove('dragging');
			loadFile(e.dataTransfer.files[0]);
		});
	}
	connected = true;
	showVoice();
	buttons();
	help();
	$('storyInfo').hidden = $('story').hidden;
	if (location.hash === '#story' && !$('story').hidden) setMode('story');
	if (location.hash === '#type') setMode('type');
	if (location.hash === '#chat' && !$('chat').hidden) setMode('chat');
}
boot().catch((e) => fail(e.message));
