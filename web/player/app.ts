import { $, button, input, dialog, label, describe, wav, icon } from '../common';
import { type VoicePrint } from '../card';
import { createCard } from '../print';
import { portrait, printCaption, renderArt, cardFace, raster, showQR } from './art';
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
	type Card,
	type Message,
} from './codec';
import { albumCover, download, readImage } from './files';
import { Player } from './sound';
import { engines, mb } from './engines';
import { prefillSVG } from '../picture/prefill.js';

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
let custom: { voice: VoicePrint; blob: Blob; url: string; permitted: boolean } | undefined;
let active: AbortController | undefined,
	task: 'generating' | 'recording' | 'opening' | 'playing' | undefined;
let take: { pcm: Float32Array; rate: number; description: string } | undefined;
let overlay = 0;
const portraits = new Map<string, HTMLCanvasElement>();
const title = () => (personal ? label(custom!.voice.name) : label(profile));
const activeArt = (openness = 0) => {
	const key = profile + openness;
	if (!portraits.has(key)) portraits.set(key, portrait(profile, openness));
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
const sound = new Player((openness) => {
	if (personal || cover || quiet.matches) return;
	renderArt(g, activeArt(openness));
});
function redraw() {
	$('poster').hidden = personal;
	button('facePlay').hidden = personal;
	button('enlarge').hidden = personal || !/[a-z0-9]/i.test(line.value);
	picture.hidden = !personal;
	$('paper').classList.toggle('personal', personal);
	button('resetArt').hidden = personal || !cover;
	if (personal) {
		picture.src = custom!.url;
		picture.alt = title() + ' • Caramel voice print';
		return;
	}
	const text = line.value;
	print.setAttribute('aria-label', (cover ? 'Your photo' : title() + ' in pixel art') + '. ' + text);
	renderArt(g, activeArt());
	printCaption(g, profile, text);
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
	const cost = engines.remaining.speak;
	const waiting = full && !engines.ready && cost > 0;
	const missing = personal && !custom?.permitted;
	for (const p of profiles) pressed(p, !personal && profile === p);
	pressed('mine', personal);
	button('mine').hidden = !custom;
	if (custom) button('mine').querySelector('span')!.textContent = label(custom.voice.name);
	$('permission').hidden = !personal || !!custom?.permitted;
	pressed('tiny', !full);
	pressed('full', full);
	button('tiny').disabled = personal;
	button('tiny').title = personal
		? 'Personal voices use the Caramel-2 model.'
		: 'Use the small neural model in the PNG';
	$('engineInfo').textContent = full
		? engines.ready
			? 'WebGPU · ready'
			: cost
				? 'WebGPU · ' + mb(cost)
				: 'WebGPU · saved'
		: 'Small model · CPU';
	$('engineNote').hidden = !full;
	if (full)
		$('engineNote').textContent = !navigator.gpu
			? 'WebGPU is unavailable. Try desktop Chrome or Edge with hardware acceleration.'
			: waiting
				? 'Load the full model in this tab. Your browser can reuse the files for other cards.'
				: 'Caramel-2 · GPU speech on this device.';
	$('intro').textContent = personal
		? 'This personal card holds a reusable voice print. Write a line to hear it with Caramel-2.'
		: cover
			? 'Your photo is the cover. ' +
				title() +
				' supplies the voice. Write a line to make a talking postcard.'
			: full
				? 'Hear this card with full Caramel-2 on your GPU. Switch to Instant for the small voice in the picture.'
				: 'Give the picture a line. A tiny speech model inside the PNG says it right here.';
	$('hint').textContent = personal
		? 'Keep this PNG private. Anyone with a copy can reuse the voice.'
		: full
			? 'Save the WAV for this exact Caramel-2 take. Shared cards open in Instant mode.'
			: cover
				? 'The PNG includes the visible photo. The link and QR share only words and a public voice.'
				: 'Share the link or tap the QR to show it full size.';
	button('save').querySelector('span')!.textContent = personal ? 'Save private PNG' : 'Save PNG';
	button('saveSVG').hidden = button('copyLink').hidden = personal;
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
	$('buildLabel').textContent = engines.remaining.record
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
	full = personal;
	sync();
	if (refresh) redraw();
}
function openMessage(msg: Message, art?: HTMLCanvasElement) {
	cover = art;
	line.value = msg.text;
	select(msg.profile);
}
function unlink() {
	if (parseLink(HOME + location.hash))
		history.replaceState(null, '', location.pathname + location.search);
}
function routed() {
	const msg = parseLink(HOME + location.hash);
	if (msg) {
		openMessage(msg);
		report('Shared line · press Speak or write your own.');
	} else if (['#bench', '#html', '#control', '#run', '#demo'].includes(location.hash))
		location.replace('lab.html' + location.hash);
}
function edit() {
	unlink();
	stop();
	redraw();
}
function recordTake(pcm: Float32Array, rate: number, ms: number) {
	const seconds = (pcm.length / rate).toFixed(1);
	const description =
		title() +
		' · ' +
		seconds +
		' s · ' +
		(full ? 'Caramel-2' : 'Instant') +
		' · ' +
		(ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms') +
		' to generate';
	take = { pcm, rate, description };
	const blob = wav(pcm, rate);
	saveWave.href = URL.createObjectURL(blob);
	saveWave.download = title() + '.wav';
	saveWave.hidden = false;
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
			report('Opening ' + title() + '.png…');
			let result;
			if (full) {
				const voice = personal ? custom!.voice : (await cardData(profile, signal)).voice;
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
				const card = await cardData(profile, signal);
				signal.throwIfAborted();
				report('Generating with the model in the PNG…');
				result = await engines.instant(text, card.weights, report);
			}
			signal.throwIfAborted();
			recordTake(result.pcm, result.sampleRate ?? 48000, result.ms);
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
	if (custom) URL.revokeObjectURL(custom.url);
	custom = { voice, permitted, blob, url: URL.createObjectURL(blob) };
	personal = full = true;
	input('allowed').checked = permitted;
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
			profile = message.profile;
			line.value = message.text;
			personal = full = false;
			cover = art;
			note = 'Recovered the voice and words from the QR code.';
		} else {
			personal = full = false;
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
button('captureVoice').onclick = async () => {
	stop(false);
	try {
		if (!recorder) {
			const src = './recorder.js';
			const module = (await import(src)) as typeof import('../recorder');
			recorder = module.recorder(encode);
		}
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
	if (!personal && full) {
		stop();
		full = false;
		sync();
	}
};
button('full').onclick = () => {
	if (!full) {
		stop();
		full = true;
		sync();
		void storage();
	}
};
button('speak').onclick = speak;
button('facePlay').onclick = () => button('speak').click();
button('enlarge').onclick = () => {
	try {
		const text = checkedText(line.value);
		showQR($<HTMLCanvasElement>('code'), profile, text);
		$('summary').textContent = title() + ' · ' + text;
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
	try {
		if (personal) {
			if (kind === 'save') download(custom!.blob, title() + '.png');
			return;
		}
		const who = profile,
			name = title(),
			text = checkedText(line.value),
			art = cover;
		if (kind === 'save') {
			await document.fonts.ready;
			const card = await cardData(who);
			const picture = await raster(cardFace(who, text, art));
			const data = await pack(picture, { ...card, text, cover: !!art });
			download(new Blob([data], { type: 'image/png' }), name + '.png');
			report('PNG saved · drop the original back here to edit it.');
		} else {
			// This is a known local template. Never parse or run an uploaded SVG.
			const response = await fetch(demo(who) + '.svg');
			if (!response.ok) throw Error('Reconnect to get the standalone player.');
			const out = prefillSVG(await response.text(), text);
			download(
				new Blob([art ? albumCover(out, art) : out], { type: 'image/svg+xml;charset=utf-8' }),
				name + '.svg',
			);
			report(
				'Open the SVG in a browser tab to speak offline.' +
					(art ? ' Its record label includes a crop of your photo.' : ''),
			);
		}
	} catch (e) {
		report(describe(e), undefined, true);
	} finally {
		b.disabled = false;
	}
}
button('save').onclick = () => save('save');
button('saveSVG').onclick = () => save('saveSVG');
let copied = 0;
button('copyLink').onclick = async () => {
	if (personal) return;
	let url;
	try {
		url = link({ profile, text: line.value });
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
