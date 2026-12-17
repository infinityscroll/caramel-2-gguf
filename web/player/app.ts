import { $, button, input, dialog, label, describe, wav, icon } from '../common';
import { type VoicePrint } from '../card';
import { createCard } from '../print';
import {
	portrait,
	printCaption,
	renderArt,
	cardFace,
	raster,
	showQR,
	type Highlight,
	type WordTime,
} from './art';
import {
	checkedText,
	profiles,
	demo,
	HOME,
	parseLink,
	link,
	pack,
	unpack,
	type Profile,
	type Speaker,
	type VoiceCode,
	voiceCode,
	decodeVoice,
	pocketDemo,
	type Card,
	type Message,
} from './codec';
import { albumCover, download, readImage } from './files';
import { Player } from './sound';
import { engines, mb } from './engines';
import { prefillSVG } from '../picture/prefill.js';
import { pocketPlayer } from '../picture/pocket.js';

const line = $<HTMLTextAreaElement>('message'),
	print = $<HTMLCanvasElement>('poster'),
	picture = $<HTMLImageElement>('custom');
const g = print.getContext('2d')!,
	saveWave = $<HTMLAnchorElement>('wav');
const originals = new Map<Profile, Card>();
const quiet = matchMedia('(prefers-reduced-motion: reduce)');
const starter = line.value;
const phrases = [
	'The dog knows how to open the fridge. We have a problem.',
	'We are now flying at an altitude of twelve pixels.',
	'You saved me as a picture. I would like a window seat.',
	'Good news. We found your luggage. It is in space.',
	'The meeting could have been a talking picture.',
	'Give me a new line. I promise I can keep a secret.',
	starter,
];
let example = 0;
let profile: Profile = 'captain',
	personal = false,
	full = false;
let cover: HTMLCanvasElement | undefined;
type OwnVoice = { permitted: boolean; weights?: Uint8Array } & (
	| { kind: 'print'; voice: VoicePrint; blob: Blob; url: string; code?: VoiceCode }
	| { kind: 'qr'; code: VoiceCode }
);
let custom: OwnVoice | undefined;
let captureFull = false;
let active: AbortController | undefined,
	task: 'generating' | 'recording' | 'opening' | 'playing' | undefined;
let take: { pcm: Float32Array; rate: number; description: string; words?: WordTime[] } | undefined;
let highlight: Highlight | undefined;
let overlay = 0;
const portraits = new Map<string, HTMLCanvasElement>();
function remember(next: OwnVoice) {
	if (custom?.kind === 'print') URL.revokeObjectURL(custom.url);
	custom = next;
	portraits.clear();
	input('allowed').checked = next.permitted;
}
function original() {
	return personal && custom?.kind === 'print' && (full || !custom.code) ? custom : undefined;
}
const botName = (code: VoiceCode) => 'Bot ' + code.serial.slice(0, 4);
const speaker = (): Speaker => (personal && !full && custom?.code ? custom.code : profile);
const title = () => {
	const who = speaker(),
		card = original();
	return card ? label(card.voice.name) : typeof who === 'string' ? label(who) : botName(who);
};
const activeArt = (openness = 0) => {
	const who = speaker();
	const key = (typeof who === 'string' ? who : who.serial) + openness;
	if (!portraits.has(key)) portraits.set(key, portrait(who, openness));
	return cover ?? portraits.get(key)!;
};
for (const [id, name] of [
	['pilot', 'captain'],
	['dj', 'ada'],
] as const) {
	const c = $<HTMLCanvasElement>(id).getContext('2d')!;
	c.imageSmoothingEnabled = false;
	c.drawImage(portrait(name), 28, 6, 44, 44, 0, 0, 44, 44);
}
const sound = new Player((openness, seconds) => {
	if (original() || (quiet.matches && seconds !== -1)) return;
	if (!cover) renderArt(g, activeArt(openness));
	highlight?.(take?.words, seconds);
});
function redraw() {
	const card = original();
	$('poster').hidden = !!card;
	button('facePlay').hidden = !!card;
	button('showCode').hidden = button('enlarge').hidden = !!card || !/[a-z0-9]/i.test(line.value);
	picture.hidden = !card;
	$('paper').classList.toggle('personal', !!card);
	button('resetArt').hidden = !!card || !cover;
	if (card) {
		picture.src = card.url;
		picture.alt = title() + ' • Caramel voice print';
		return;
	}
	const text = line.value;
	print.setAttribute('aria-label', (cover ? 'Your photo' : title() + ' in pixel art') + '. ' + text);
	renderArt(g, activeArt());
	highlight = printCaption(g, speaker(), text);
}
function report(text = '', portion?: number, error = false) {
	$('report').textContent = text;
	$('report').classList.toggle('error', error);
	$('loading').hidden = portion === undefined;
	if (portion !== undefined)
		$<HTMLProgressElement>('progress').value = Math.max(0, Math.min(1, portion));
}
function pressed(id: string, on: boolean) {
	button(id).setAttribute('aria-pressed', String(on));
}
function sync() {
	const card = original();
	const pocket = personal && !card;
	const qrOnly = personal && custom?.kind === 'qr';
	const cost = engines.remaining.speak;
	const waiting = full && !engines.ready && cost > 0;
	const missing = personal && !custom?.permitted;
	for (const p of profiles) pressed(p, !personal && profile === p);
	pressed('mine', personal);
	button('mine').hidden = !custom;
	if (custom)
		button('mine').querySelector('span')!.textContent =
			custom.kind === 'print' ? label(custom.voice.name) : botName(custom.code);
	$('permission').hidden = !personal || !!custom?.permitted;
	pressed('tiny', !full);
	pressed('full', full);
	button('tiny').textContent = personal ? 'Pocket' : 'Instant';
	$('models').hidden = qrOnly;
	$('botInfo').hidden = !qrOnly;
	button('tiny').title = personal
		? 'Approximate pitch and tone as a small robot voice'
		: 'Use the small neural model in the PNG';
	$('engineInfo').textContent = full
		? engines.ready
			? 'WebGPU · ready'
			: cost
				? 'WebGPU · ' + mb(cost)
				: 'WebGPU · saved'
		: personal
			? '88 bytes · CPU'
			: 'Small model · CPU';
	$('engineNote').hidden = !full;
	if (full)
		$('engineNote').textContent = !navigator.gpu
			? 'WebGPU is unavailable. Try desktop Chrome or Edge with hardware acceleration.'
			: waiting
				? 'Load the full model in this tab. Your browser can reuse the files for other cards.'
				: 'Caramel-2 · GPU speech on this device.';
	$('lead').textContent = pocket ? '88 bytes ' : 'This PNG ';
	$('emphasis').textContent = pocket ? 'talk.' : 'talks.';
	$('intro').textContent = pocket
		? 'The QR holds a tiny voice profile. Give this robot a new line, or scan the code to take it with you.'
		: card
			? full
				? 'Play this voice print with Caramel-2 on your GPU. Choose Pocket for a robot version.'
				: 'Pocket estimates pitch and tone from your PNG. Press Speak to meet your robot, or choose Caramel-2 for the original voice.'
			: cover
				? 'Your photo is the cover. ' +
					title() +
					' supplies the voice. Write a line to make a talking postcard.'
				: full
					? 'Hear this card with full Caramel-2 on your GPU. Switch to Instant for the small voice in the picture.'
					: 'Give the picture a line. A tiny speech model inside the PNG says it right here.';
	$('hint').textContent = pocket
		? 'Anyone with the code, link or file can reuse this robot voice. Share only with permission.'
		: card
			? 'Keep this PNG private. Anyone with a copy can reuse the voice.'
			: full
				? 'Save the WAV for this exact Caramel-2 take. Shared cards open in Instant mode.'
				: cover
					? 'The PNG includes the visible photo. The link and QR share only words and a public voice.'
					: 'Share the link or tap the QR to show it full size.';
	button('save').querySelector('span')!.textContent = card ? 'Save private PNG' : 'Save PNG';
	button('saveSVG').hidden = button('copyLink').hidden = !!card;
	$('scanNote').textContent = pocket
		? 'The code includes the words and a reusable voice profile. Your photo stays out of the code.'
		: 'Opens the exact words and Instant voice on a phone. The link omits your photo.';
	$('count').textContent = line.value.length + ' / ' + line.maxLength;
	const busy = !!active,
		playing = task === 'playing';
	button('speak').disabled =
		!busy && (!line.value.trim() || missing || (full && !navigator.gpu && !take));
	button('facePlay').disabled = waiting || button('speak').disabled;
	button('facePlay').title = waiting
		? 'Use the load button to start Caramel-2.'
		: 'Play or stop this card';
	button('speak').classList.toggle('running', busy);
	icon('speak', busy ? 'stop' : take ? 'repeat' : 'play');
	button('speak').querySelector('span')!.textContent = busy
		? playing
			? 'Stop'
			: 'Cancel'
		: take
			? 'Replay'
			: waiting
				? 'Load ' + mb(cost) + ' & speak'
				: 'Speak';
	button('clear').disabled = busy;
	$('buildLabel').textContent = !captureFull
		? 'Make voice QR'
		: engines.remaining.record
			? 'Create PNG · ' + mb(engines.remaining.record)
			: 'Create PNG';
}
async function storage() {
	await engines.check();
	sync();
}
function stop(clear = true) {
	const running = active;
	active = undefined;
	task = undefined;
	running?.abort();
	engines.cancel();
	sound.stop();
	if (clear) {
		take = undefined;
		if (saveWave.hasAttribute('href')) URL.revokeObjectURL(saveWave.href);
		saveWave.hidden = true;
		saveWave.removeAttribute('href');
		$('plainLink').hidden = true;
	}
	report();
	sync();
}
function begin(kind: typeof task) {
	stop(false);
	active = new AbortController();
	task = kind;
	sync();
	return active.signal;
}
function finish(signal: AbortSignal, text: string, error = false) {
	if (signal.aborted || active?.signal !== signal) return;
	active = undefined;
	task = undefined;
	report(text, undefined, error);
	sync();
}
function failed(signal: AbortSignal, e: unknown) {
	if (signal.aborted) return;
	sound.stop();
	engines.cancel();
	finish(signal, describe(e), true);
	void storage();
}
async function cardData(who: Profile, signal?: AbortSignal) {
	let card = originals.get(who);
	if (!card) {
		const r = await fetch(demo(who) + '.png', { signal });
		if (!r.ok) throw Error('Could not load the demo card. Open a saved PNG or reconnect.');
		card = await unpack(new Uint8Array(await r.arrayBuffer()));
		if (!card || card.profile !== who)
			throw Error('The site and its cards are out of sync. Refresh this page.');
		originals.set(who, card);
	}
	return card;
}
function select(who: Profile | 'mine', refresh = true) {
	stop();
	personal = who === 'mine';
	if (!personal) profile = who as Profile;
	full = false;
	sync();
	if (refresh) redraw();
}
function setMessage(msg: Message, art?: HTMLCanvasElement) {
	cover = art;
	line.value = msg.text;
	full = false;
	if (typeof msg.profile === 'string') {
		profile = msg.profile;
		personal = false;
	} else {
		remember({ kind: 'qr', code: msg.profile, permitted: true });
		personal = true;
	}
}
function unlink() {
	if (location.hash === '#pocket' || parseLink(HOME + location.hash))
		history.replaceState(null, '', location.pathname + location.search);
}
function routed() {
	const msg =
		location.hash === '#pocket'
			? { profile: decodeVoice(pocketDemo), text: 'I live in a QR code. Give me a new line.' }
			: parseLink(HOME + location.hash);
	if (msg) {
		stop();
		setMessage(msg);
		sync();
		redraw();
		if (location.hash === '#pocket') window.scrollTo({ top: 0, behavior: 'instant' });
		report('Shared line · press Speak or write your own.');
	} else if (location.hash.startsWith('#v1=')) {
		report('This link is damaged. Ask for the original voice QR.', undefined, true);
	} else if (['#bench', '#html', '#control', '#run', '#demo'].includes(location.hash))
		location.replace('lab.html' + location.hash);
}
function edit() {
	unlink();
	stop();
	redraw();
}
function recordTake(pcm: Float32Array, rate: number, ms: number, words?: WordTime[]) {
	const seconds = (pcm.length / rate).toFixed(1);
	const description =
		title() +
		' · ' +
		seconds +
		' s · ' +
		(full ? 'Caramel-2' : personal ? 'Pocket' : 'Instant') +
		' · ' +
		(ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms') +
		' to generate';
	take = { pcm, rate, description, words };
	const blob = wav(pcm, rate);
	saveWave.href = URL.createObjectURL(blob);
	saveWave.download = title() + '.wav';
	saveWave.hidden = false;
}
async function personalWeights(signal: AbortSignal) {
	const current = custom;
	if (!current?.permitted) throw Error('Please confirm permission to use this voice.');
	if (current.weights) return current.weights;
	const payload = current.code
		? { code: current.code.bytes }
		: current.kind === 'print'
			? { rows: current.voice.embeddings }
			: undefined;
	if (!payload) throw Error('Choose a voice first.');
	const result = await engines.pocket(payload, report);
	signal.throwIfAborted();
	current.code = voiceCode(result.code);
	current.weights = result.weights;
	sync();
	redraw();
	return current.weights;
}
async function speak() {
	if (active) {
		const text = take?.description || 'Stopped.';
		stop(false);
		report(text);
		void storage();
		return;
	}
	const signal = begin('generating');
	try {
		const text = checkedText(line.value);
		if (personal && !custom?.permitted) throw Error('Confirm you have permission to use this voice.');
		await sound.unlock();
		signal.throwIfAborted();
		if (!take) {
			report(personal && !full ? 'Opening the small voice engine…' : 'Opening ' + title() + '.png…');
			let result;
			if (full) {
				const voice = personal ? original()!.voice : (await cardData(profile, signal)).voice;
				signal.throwIfAborted();
				result = await engines.speak(
					text,
					voice,
					report,
					(pcm, n) => {
						const live = sound.stream(pcm);
						if (live && task !== 'playing') {
							task = 'playing';
							sync();
						}
						report((live ? 'Playing' : 'Generating') + ' · ' + (n * 0.16).toFixed(1) + ' s of speech');
					},
					signal,
				);
			} else {
				const weights = personal
					? await personalWeights(signal)
					: (await cardData(profile, signal)).weights;
				signal.throwIfAborted();
				report(
					personal ? 'Generating speech from the QR profile…' : 'Generating with the model in the PNG…',
				);
				result = await engines.instant(text, weights, report);
			}
			signal.throwIfAborted();
			recordTake(result.pcm, result.sampleRate ?? 48000, result.ms, result.words);
		}
		const { pcm, rate, description } = take!;
		task = 'playing';
		sync();
		report('Playing · ' + title() + ' · ' + (pcm.length / rate).toFixed(1) + ' s');
		sound.play(pcm, rate, () => finish(signal, description));
		if (full) void storage();
	} catch (e) {
		failed(signal, e);
	}
}
async function install(voice: VoicePrint, permitted: boolean, signal: AbortSignal) {
	const blob = await createCard(voice);
	signal.throwIfAborted();
	remember({ kind: 'print', voice, permitted, blob, url: URL.createObjectURL(blob) });
	personal = true;
	full = permitted;
	cover = undefined;
	redraw();
	sync();
}
async function read(file: File) {
	stop();
	const signal = begin('opening');
	report('Reading the picture…');
	try {
		const found = await readImage(file);
		signal.throwIfAborted();
		unlink();
		const { card, voice, message, art } = found;
		let note = '';
		if (card) {
			originals.set(card.profile, card);
			profile = card.profile;
			personal = full = false;
			cover = art;
			line.value = card.text;
			note = 'Opened ' + title() + '.png · edit the line and press Speak.';
		} else if (voice) {
			if (found.profile) {
				profile = found.profile;
				personal = full = false;
				cover = undefined;
				note =
					'Recognized the ' +
					title() +
					' voice print. Instant uses the small model. Choose Caramel-2 for the original engine.';
			} else {
				await install(voice, false, signal);
				note = 'Personal voice loaded locally. Confirm permission below the editor.';
			}
		} else if (message) {
			setMessage(message, art);
			note = 'Recovered the voice and words from the QR code.';
		} else {
			if (original()) {
				if (!custom?.code) throw Error('Press Speak in Pocket before adding a photo.');
				full = false;
			}
			cover = art;
			note = 'New cover · the speaker is ' + title() + '.';
		}
		redraw();
		finish(signal, note);
		focusEditor();
	} catch (e) {
		failed(signal, e);
	}
}
function focusEditor() {
	if (matchMedia('(pointer:fine)').matches) {
		line.focus({ preventScroll: true });
		line.select();
	}
	if ($('paper').getBoundingClientRect().bottom < 0) $('title').scrollIntoView({ block: 'center' });
}
async function encode(name: string, pcm: Float32Array) {
	stop();
	unlink();
	const signal = begin('recording');
	try {
		if (!captureFull) {
			report('Opening the small voice engine…', 0);
			const result = await engines.pocket({ pcm }, report);
			signal.throwIfAborted();
			remember({ kind: 'qr', code: voiceCode(result.code), permitted: true, weights: result.weights });
			personal = true;
			full = false;
			if (line.value === starter || !line.value.trim())
				line.value = 'I live in a QR code. Give me a new line.';
			redraw();
			finish(signal, 'Your voice QR is ready. Press Speak to hear your robot.');
			focusEditor();
			return;
		}
		report('Preparing the encoder…', 0);
		const { voice } = await engines.encode(pcm, name, report);
		signal.throwIfAborted();
		await install(voice, true, signal);
		finish(signal, 'Your PNG is ready. Save it or write a line to speak.');
		focusEditor();
	} catch (e) {
		failed(signal, e);
	} finally {
		void storage();
	}
}

let recorder: ReturnType<typeof import('../recorder').recorder> | undefined;
function captureMode(useCaramel: boolean) {
	captureFull = useCaramel;
	pressed('quickCapture', !useCaramel);
	pressed('fullCapture', useCaramel);
	$('nameField').hidden = !useCaramel;
	$('recordNote').textContent = useCaramel
		? 'The encoder loads up to 275 MB. Playback needs desktop WebGPU and up to 535 MB more with the encoder cached. Keep voice prints private.'
		: 'Make an 88-byte robot voice based on pitch and tone. Anyone with the QR can reuse it. The small model loads about 1.7 MB. Your recording stays on this device.';
	if (!useCaramel && input('name').getAttribute('aria-invalid') === 'true') {
		input('name').value = 'pilot';
		input('name').dispatchEvent(new Event('input'));
	}
	sync();
}
button('quickCapture').onclick = () => captureMode(false);
button('fullCapture').onclick = () => captureMode(true);
button('captureVoice').onclick = async () => {
	stop(false);
	try {
		if (!recorder) {
			const src = './recorder.js';
			const module = (await import(src)) as typeof import('../recorder');
			recorder = module.recorder(encode);
		}
		captureMode(false);
		recorder(!!custom);
	} catch {
		report('Could not open the recorder. Reconnect and try again.', undefined, true);
	}
};
dialog('capture')
	.querySelector('button.x')!
	.addEventListener('click', () => dialog('capture').close());
input('allowed').onchange = () => {
	if (custom && personal) {
		custom.permitted = input('allowed').checked;
		sync();
	}
};
for (const name of profiles)
	button(name).onclick = () => {
		unlink();
		select(name);
	};
button('mine').onclick = () => {
	if (custom) {
		unlink();
		select('mine');
	}
};
button('tiny').onclick = () => {
	if (full) {
		stop();
		full = false;
		sync();
		redraw();
	}
};
button('full').onclick = () => {
	if (!full && (!personal || custom?.kind === 'print')) {
		stop();
		full = true;
		sync();
		redraw();
		void storage();
	}
};
button('speak').onclick = speak;
button('facePlay').onclick = () => button('speak').click();
button('showCode').onclick = () => button('enlarge').click();
button('saveQR').onclick = async () => {
	try {
		const bytes = await raster($<HTMLCanvasElement>('code'));
		download(new Blob([bytes], { type: 'image/png' }), title() + '-QR.png');
	} catch (e) {
		$('scanError').textContent = describe(e);
	}
};
button('printCard').onclick = () => {
	dialog('scan').close();
	stop(false);
	window.print();
};
button('shareQR').onclick = async () => {
	try {
		await navigator.share({ title: 'Voice.png', url: link({ profile: speaker(), text: line.value }) });
	} catch (e) {
		if (!(e instanceof DOMException && e.name === 'AbortError'))
			$('scanError').textContent = 'Could not share. Close this panel and use Copy link.';
	}
};
button('enlarge').onclick = () => {
	try {
		const text = checkedText(line.value);
		showQR($<HTMLCanvasElement>('code'), speaker(), text);
		$('summary').textContent = title() + ' · ' + text;
		$('scanError').textContent = '';
		button('shareQR').hidden = typeof navigator.share !== 'function';
		dialog('scan').showModal();
	} catch (e) {
		report(describe(e), undefined, true);
	}
};
button('exitScan').onclick = () => dialog('scan').close();
button('example').onclick = () => {
	line.value = phrases[example++ % phrases.length];
	edit();
};
button('resetArt').onclick = () => {
	cover = undefined;
	redraw();
	sync();
};
line.oninput = edit;
window.addEventListener('keydown', (e) => {
	if (dialog('capture').open || dialog('scan').open) return;
	if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.repeat) {
		e.preventDefault();
		button('speak').click();
	}
	if (e.key === 'Escape' && active) button('speak').click();
});
button('open').onclick = () => input('file').click();
input('file').onchange = () => {
	const f = input('file').files?.[0];
	input('file').value = '';
	if (f) void read(f);
};
window.addEventListener('paste', (e) => {
	if (dialog('capture').open || dialog('scan').open) return;
	const file = e.clipboardData?.files[0];
	if (file?.type.startsWith('image/')) {
		e.preventDefault();
		void read(file);
	}
});
window.addEventListener('dragover', (e) => {
	if (!e.dataTransfer?.types.includes('Files')) return;
	e.preventDefault();
	e.dataTransfer.dropEffect = 'copy';
	$('drop').hidden = false;
	clearTimeout(overlay);
	overlay = window.setTimeout(() => ($('drop').hidden = true), 600);
});
window.addEventListener('dragleave', (e) => {
	if (!e.relatedTarget) $('drop').hidden = true;
});
window.addEventListener('drop', (e) => {
	if (!e.dataTransfer?.types.includes('Files')) return;
	e.preventDefault();
	$('drop').hidden = true;
	const f = e.dataTransfer.files[0];
	if (f && !dialog('capture').open && !dialog('scan').open) void read(f);
});
button('tryOld').onclick = async () => {
	try {
		const r = await fetch('Captain.png');
		if (!r.ok) throw Error('Reconnect to load the original voice card.');
		await read(new File([await r.blob()], 'Captain.png', { type: 'image/png' }));
		window.scrollTo({ top: 0 });
	} catch (e) {
		report(describe(e), undefined, true);
	}
};
async function save(kind: 'save' | 'saveSVG') {
	const b = button(kind);
	b.disabled = true;
	let pending: AbortSignal | undefined;
	try {
		const originalCard = original();
		if (originalCard) {
			if (kind === 'save') download(originalCard.blob, title() + '.png');
			return;
		}
		const who = speaker(),
			name = title(),
			text = checkedText(line.value),
			art = cover;
		if (kind === 'save') {
			await document.fonts.ready;
			const picture = await raster(cardFace(who, text, art));
			const data =
				typeof who === 'string'
					? await pack(picture, { ...(await cardData(who)), text, cover: !!art })
					: picture;
			download(new Blob([data], { type: 'image/png' }), name + '.png');
			report('PNG saved · drop the original back here to edit it.');
		} else {
			// This is a known local template. Never parse or run an uploaded SVG.
			let weights: Uint8Array | undefined;
			if (typeof who !== 'string') {
				weights = custom?.weights;
				if (!weights) {
					if (active) throw Error('Finish preparing this voice before saving an SVG.');
					pending = begin('generating');
					weights = await personalWeights(pending);
					pending.throwIfAborted();
				}
			}
			const response = await fetch(typeof who === 'string' ? demo(who) + '.svg' : 'Pocket.txt', {
				signal: pending,
			});
			if (!response.ok) throw Error('Reconnect to get the standalone player.');
			const template = await response.text();
			pending?.throwIfAborted();
			const out = prefillSVG(weights ? pocketPlayer(template, weights) : template, text);
			download(
				new Blob([art ? albumCover(out, art) : out], { type: 'image/svg+xml;charset=utf-8' }),
				name + '.svg',
			);
			if (pending) finish(pending, '');
			report(
				'Open the SVG in a browser tab to speak offline.' +
					(art ? ' Its record label includes a crop of your photo.' : ''),
			);
		}
	} catch (e) {
		if (pending) failed(pending, e);
		else report(describe(e), undefined, true);
	} finally {
		b.disabled = false;
	}
}
button('save').onclick = () => save('save');
button('saveSVG').onclick = () => save('saveSVG');
let copied = 0;
button('copyLink').onclick = async () => {
	if (original()) return;
	let url;
	try {
		url = link({ profile: speaker(), text: line.value });
	} catch (e) {
		report(describe(e), undefined, true);
		return;
	}
	try {
		await navigator.clipboard.writeText(url);
		const el = button('copyLink').querySelector('span')!;
		el.textContent = 'Copied';
		icon('copyLink', 'check');
		clearTimeout(copied);
		copied = window.setTimeout(() => {
			el.textContent = 'Copy link';
			icon('copyLink', 'link');
		}, 1800);
	} catch {
		input('url').value = url;
		$('plainLink').hidden = false;
		input('url').select();
	}
};
button('clear').onclick = async () => {
	if (active) return;
	try {
		await engines.remove();
		sync();
		$('cleared').textContent = 'Stored Caramel-2 model files removed.';
	} catch {
		$('cleared').textContent = 'Storage is unavailable in this browser.';
	}
};
window.addEventListener('pagehide', () => stop());
window.addEventListener('hashchange', routed);
routed();
sync();
redraw();
void storage();
void document.fonts.ready.then(redraw);
if ('serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol)) {
	navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
}
