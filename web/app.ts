import { $, button, dialog, icon, input, from64, describe, label } from './common';
declare const PERSONAL: boolean;
import { recorder } from './recorder';
import { deck } from './playback';
import { readCard, type VoicePrint } from './card';
import { createCard } from './print';
const audio = deck();
const line = $<HTMLTextAreaElement>('line');
const loading = $('loading').querySelector('progress')!;
const speak = button('speak'),
	model = button('model'),
	add = button('newVoice');
const work = dialog('work'),
	files = dialog('files');
const samples = [
	'I’m an HTML file. Everything you need to hear my voice is inside this one page.',
	'The last train to London leaves at midnight.',
	'The weather is perfect for flying today.',
	'I saved you a seat by the window.',
	'Five seconds ago, I was a recording. Now I can say anything you type.',
	'A little more coffee, and we might just finish this chapter.',
];
let active = 0,
	names: string[] = [],
	custom = '',
	status: 'opening' | 'ready' | 'speaking' | 'busy' | 'failed' = 'opening';
let synth = false,
	full = false,
	fast = true,
	cancelled = false;
let current = 0,
	seed = 42,
	worker: Worker,
	fromZip = false,
	timer = 0,
	clock = 0;
const links: string[] = [];
const screen = $('instrument').querySelector('.screen')!;
const error = (message = '') => {
	$('error').textContent = message;
};
const short = (n: string) => (n.length <= 16 ? n : n.slice(0, 13) + '…');
const who = () => (active < 0 ? custom : names[active] || 'voice');
const nameOf = () => label(who());
const level = (n: number) => Math.min(1, Math.max(0, n));
const downloadable = (name: string, blob: Blob) => {
	const link = document.createElement('a');
	link.href = URL.createObjectURL(blob);
	link.download = name;
	links.push(link.href);
	return link;
};
function notices() {
	const link = downloadable(
		'Caramel-credits.txt',
		new Blob([$('thirdParty').textContent!], { type: 'text/plain' }),
	);
	link.textContent = 'Notices and licenses';
	link.className = 'text';
	return link;
}
button('credits').onclick = () => {
	const link = notices();
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};
button('info').onclick = () => dialog('about').showModal();
document
	.querySelectorAll<HTMLButtonElement>('dialog .x')
	.forEach((b) => (b.onclick = () => b.closest('dialog')!.close()));
work.oncancel = (e) => e.preventDefault();
files.onclose = () => {
	const printed = $<HTMLImageElement>('printed');
	printed.hidden = true;
	printed.removeAttribute('src');
	for (const u of links.splice(0)) URL.revokeObjectURL(u);
};
function power(state: string, ok: boolean) {
	$('power').textContent = state;
	$('status').className = ok ? 'status ok' : 'status off';
}
function update() {
	const ready = status === 'ready',
		speaking = status === 'speaking';
	speak.disabled = speaking ? cancelled : !(ready && synth && line.value.trim());
	icon('speak', speaking ? 'stop' : 'play');
	speak.querySelector('span')!.textContent = speaking ? 'Stop' : 'Speak';
	screen.classList.toggle('busy', speaking || status === 'opening');
	$('count').textContent = line.value.length + ' / 400';
	model.disabled = !ready;
	if (!PERSONAL) {
		button('openCard').disabled = !ready || !full;
		button('saveCard').disabled = !ready || active >= 0;
	}
	add.disabled = !ready;
	button('example').disabled = speaking;
	button('fast').disabled = button('detail').disabled = !ready;
	button('exportVoice').disabled = button('erase').disabled = !ready;
	$('voices')
		.querySelectorAll('button')
		.forEach((b) => (b.disabled = !ready));
	line.readOnly = speaking;
}
function select(index: number) {
	if (index !== active) {
		audio.discard();
		$('links').replaceChildren();
	}
	active = index;
	const mine = index < 0;
	$('personal').hidden = !mine;
	$('myFile').textContent = short(nameOf()) + '.html';
	button('exportVoice').title = 'Save ' + nameOf() + '.html';
	$('channel').textContent = mine
		? '· Custom'
		: names.length === 1
			? '· Personal'
			: String(index + 1).padStart(2, '0');
	$('voices')
		.querySelectorAll('button')
		.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.index) === index)));
	if (status === 'ready' && synth) {
		audio.message(short(nameOf()) + ' · Ready');
		error();
	}
}
function choices() {
	const colors = [
		['#bc431b', '#ff7b49'],
		['#336d62', '#79c9b1'],
		['#7660a2', '#cdb2ff'],
		['#b35100', '#ffae33'],
	];
	const waves = [
		[4, 11, 17, 8, 13, 5],
		[10, 5, 13, 20, 10, 4],
		[5, 14, 9, 5, 18, 8],
		[5, 9, 18, 14, 8, 12],
	];
	$('voices').replaceChildren();
	function option(name: string, i: number) {
		const n = i < 0 ? 3 : i,
			b = document.createElement('button'),
			span = document.createElement('span');
		b.className = 'key';
		b.dataset.index = String(i);
		b.style.setProperty('--color', colors[n][0]);
		b.style.setProperty('--bright', colors[n][1]);
		const shape = waves[n].map((h, j) => 'M' + (2 + 4 * j) + ' ' + (12 - h / 2) + 'v' + h).join('');
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		svg.setAttribute('aria-hidden', 'true');
		const path = document.createElementNS(svg.namespaceURI, 'path');
		path.setAttribute('d', shape);
		svg.append(path);
		span.textContent = label(name);
		b.append(svg, span);
		b.onclick = () => select(i);
		$('voices').append(b);
	}
	names.forEach(option);
	if (custom) option(custom, -1);
}
function mode(on: boolean) {
	fast = on;
	button('fast').setAttribute('aria-pressed', String(on));
	button('detail').setAttribute('aria-pressed', String(!on));
}
button('fast').onclick = () => mode(true);
button('detail').onclick = () => mode(false);
button('example').onclick = () => {
	line.value = samples[++current % samples.length];
	line.focus();
	update();
};
line.oninput = update;
if (!navigator.platform.toLowerCase().includes('mac')) $('shortcut').textContent = 'Ctrl ↵';
line.onkeydown = (e) => {
	if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
		e.preventDefault();
		speak.click();
	}
};
speak.onclick = () => {
	if (status === 'speaking') {
		cancelled = true;
		worker.postMessage({ kind: 'cancel' });
		audio.discard();
		audio.message('Stopping');
		update();
		return;
	}
	if (!line.value.trim() || status !== 'ready' || !synth) return;
	cancelled = false;
	status = 'speaking';
	error();
	update();
	audio.start();
	worker.postMessage({
		kind: 'speak',
		text: line.value,
		voice: active,
		seed,
		steps: fast ? 'fast' : 10,
	});
	seed = crypto.getRandomValues(new Uint32Array(1))[0];
};
function busy(text: string) {
	status = 'busy';
	audio.pause();
	update();
	error();
	$('busyTitle').textContent = text;
	$('stage').textContent = 'Preparing the model';
	$<HTMLProgressElement>('bar').value = 0;
	$('elapsed').textContent = 'Keep this tab open.';
	clock = performance.now();
	timer = window.setInterval(() => {
		$('elapsed').textContent =
			((performance.now() - clock) / 1000).toFixed(1) + ' s elapsed · Keep this tab open.';
	}, 200);
	work.showModal();
}
function finish() {
	clearInterval(timer);
	work.close();
	status = 'ready';
	update();
}
let dropCard: (file: File) => void = () => {};
if (!PERSONAL) {
	const chooser = input('importFile'),
		sheet = dialog('cardPrompt'),
		allow = input('cardConsent');
	const picture = $<HTMLImageElement>('incoming');
	let pending: VoicePrint | undefined;
	let revision = 0;
	button('openCard').onclick = () => chooser.click();
	chooser.onchange = () => {
		const f = chooser.files?.[0];
		if (f) dropCard(f);
		chooser.value = '';
	};
	sheet.onclose = () => {
		if (picture.hasAttribute('src')) URL.revokeObjectURL(picture.src);
		picture.removeAttribute('src');
		pending?.embeddings.fill(0);
		pending = undefined;
		allow.checked = false;
		button('restore').disabled = true;
	};
	dropCard = async (file) => {
		if (status !== 'ready' || !full || document.querySelector('dialog[open]')) return;
		const ticket = ++revision;
		try {
			const incoming = await readCard(file);
			if (revision !== ticket || status !== 'ready' || document.querySelector('dialog[open]')) return;
			audio.pause();
			pending = incoming;
			picture.src = URL.createObjectURL(new Blob([file], { type: 'image/png' }));
			$('cardName').textContent = label(incoming.name);
			$('replaceCard').hidden = !custom;
			error();
			sheet.showModal();
		} catch (e) {
			error(describe(e));
		}
	};
	allow.onchange = () => (button('restore').disabled = !allow.checked);
	button('restore').onclick = () => {
		if (!allow.checked || !pending || status !== 'ready') return;
		const { name, embeddings } = pending;
		pending = undefined;
		sheet.close();
		busy('Loading your voice');
		worker.postMessage({ kind: 'compile', name, pcm: embeddings }, [embeddings.buffer]);
	};
	button('saveCard').onclick = () => {
		busy('Printing a voice card');
		worker.postMessage({ kind: 'export', format: 'card', voice: active });
	};
}
async function offerCard(d: VoicePrint) {
	try {
		const file = await createCard(d);
		const preview = $<HTMLImageElement>('printed');
		const link = downloadable(label(d.name) + '.png', file);
		preview.src = link.href;
		preview.hidden = false;
		$('fileLabel').textContent = 'Voice card · Caramel-2';
		$('fileTitle').textContent = label(d.name) + '.png';
		$('explain').textContent =
			'This small image holds the voice. Drop the original PNG into Caramel.html to use it again. Keep the file private and avoid resizing or converting it.';
		const size = document.createElement('small');
		size.textContent = Math.round(file.size / 1000) + ' kB ↓';
		link.className = 'key primary';
		link.append('Save PNG', size);
		$('links').replaceChildren(link);
		finish();
		files.showModal();
	} catch (e) {
		finish();
		error(describe(e));
	}
}
const capture = PERSONAL
	? () => {}
	: recorder((name, pcm) => {
			busy('Building your voice');
			worker.postMessage({ kind: 'compile', name, pcm }, [pcm.buffer]);
		});
add.onclick = () => {
	audio.pause();
	capture(Boolean(custom));
};
button('erase').onclick = () => {
	if (
		!window.confirm(
			'Remove this voice from the current tab? Any files you saved will stay on your computer.',
		)
	)
		return;
	audio.discard();
	worker.postMessage({ kind: 'forget' });
};
button('exportVoice').onclick = () => {
	busy('Making your HTML');
	worker.postMessage({ kind: 'export', format: 'page', voice: active });
};
model.onclick = () => {
	busy('Preparing GGUFs');
	worker.postMessage({ kind: 'export', format: 'pair', voice: active });
};

function offer(d: {
	type: 'pair' | 'page';
	main: Blob;
	audio: Blob;
	name: string;
	file: Blob;
	personal: boolean;
}) {
	finish();
	const one = d.type === 'page';
	const list = $('links');
	list.replaceChildren();
	$('fileLabel').textContent = one ? 'Personal HTML · WebGPU' : 'Model files · GGUF';
	$('fileTitle').textContent = one ? label(d.name) + '.html' : 'Use with llama.cpp';
	$('explain').textContent = one
		? 'Save this one file. Open it in Chrome or Edge to write new lines offline. It contains your fitted voice and both models. Your recording stays behind.'
		: 'Save both files to the same folder and use them with llama-tts or llama-server. ' +
			(d.personal || !full
				? 'The pair contains one fixed voice.'
				: 'This original pair includes all three starter voices.');
	function item(name: string, text: string, blob: Blob) {
		const a = downloadable(name, blob),
			span = document.createElement('span');
		span.textContent = text;
		const size = document.createElement('small');
		size.textContent = Math.round(blob.size / 1e6) + ' MB ↓';
		a.className = 'key' + (one ? ' primary' : '');
		a.append(span, size);
		list.append(a);
	}
	if (one) item(label(d.name) + '.html', 'Save HTML', d.file);
	else {
		item('caramel-2-Q4_0.gguf', 'Backbone', d.main);
		item('mmproj-caramel-2-Q4_0.gguf', 'Audio model', d.audio);
		list.append(notices());
	}
	files.showModal();
}
function fail(message: string) {
	if (work.open) finish();
	audio.release();
	synth = false;
	status = names.length ? 'ready' : 'failed';
	power('Unavailable', false);
	audio.message('WebGPU unavailable');
	error(
		message +
			' Use desktop Chrome or Edge with hardware acceleration, or open Caramel-2 Desktop for CPU speech.',
	);
	update();
}

function startWorker() {
	const url = URL.createObjectURL(new Blob([$('engine').textContent!], { type: 'text/javascript' }));
	const w = new Worker(url);
	URL.revokeObjectURL(url);
	worker = w;
	w.onerror = (e) => {
		if (w === worker)
			fail(e.message || 'The browser stopped the voice engine. Close other tabs and reopen this file.');
	};
	w.onmessage = ({ data: d }) => {
		if (w !== worker) return;
		switch (d.type) {
			case 'progress':
				if (status === 'opening') {
					const n = fromZip ? d.portion : 0.72 + d.portion * 0.28;
					loading.value = level(n);
					audio.message(d.label + ' · ' + Math.floor(100 * level(n)) + '%');
				} else {
					$('stage').textContent = d.label;
					$<HTMLProgressElement>('bar').value = level(d.portion);
				}
				break;
			case 'ready':
				names = d.names;
				full = d.studio;
				synth = !d.unavailable;
				$('loading').hidden = true;
				$('pair').textContent = d.id;
				add.hidden = $('guide').hidden = !full;
				if (fromZip) {
					line.value = 'I can speak right here in your browser. Give me a sentence to try.';
				}
				if (!full) {
					$('brand').textContent = label(names[0]);
					document.title = label(names[0]) + '.html · Caramel-2';
					line.value = 'I’m a voice inside an HTML file. You can make me say anything you type.';
				}
				status = 'ready';
				choices();
				select(0);
				update();
				if (d.unavailable) fail(d.unavailable);
				else power('Local · WebGPU', true);
				break;
			case 'lost':
				fail(d.message);
				break;
			case 'voice':
				finish();
				custom = d.name;
				audio.discard();
				choices();
				select(-1);
				update();
				seed = 42;
				line.focus();
				line.select();
				break;
			case 'forgotten':
				custom = '';
				choices();
				select(0);
				update();
				break;
			case 'card':
				if (!PERSONAL) void offerCard(d);
				break;
			case 'page':
			case 'pair':
				offer(d);
				break;
			case 'chunk':
				if (!cancelled) audio.feed(d.pcm);
				break;
			case 'audio':
			case 'cancelled':
				finish();
				if (d.type === 'audio' && !cancelled) audio.keep(d.pcm, nameOf(), d.ms);
				else {
					audio.discard();
					audio.message(short(nameOf()) + ' · Ready');
				}
				break;
			case 'error':
				if (d.kind === 'load') {
					if (fromZip) {
						promptZip();
						error('Choose the unmodified Desktop ZIP from the v0.1.0 or v0.2.0 release. ' + d.message);
					} else fail(d.message);
				} else {
					if (d.kind === 'speak') {
						audio.discard();
						audio.message('Try a new take');
					}
					finish();
					error(d.message);
				}
		}
	};
}
function promptZip() {
	document.title = 'Open Caramel-2 Desktop · Browser studio';
	worker?.terminate();
	status = 'opening';
	$('intro').hidden = false;
	$('instrument').hidden = $('foot').hidden = true;
	power('Local files only', true);
}
function loadZip(f?: File) {
	if (!f || $('intro').hidden) return;
	error();
	$('intro').hidden = true;
	$('instrument').hidden = $('foot').hidden = false;
	fromZip = true;
	loading.value = 0;
	startWorker();
	worker.postMessage({ kind: 'load', file: f });
}
button('chooseZip').onclick = () => input('desktop').click();
input('desktop').onchange = () => {
	loadZip(input('desktop').files?.[0]);
	input('desktop').value = '';
};
window.ondragover = (e) => {
	e.preventDefault();
	if (!$('intro').hidden) $('intro').classList.add('over');
	else if (!PERSONAL && full && status === 'ready') $('instrument').classList.add('over');
};
window.ondragleave = () => {
	$('intro').classList.remove('over');
	$('instrument').classList.remove('over');
};
window.ondrop = (e) => {
	e.preventDefault();
	$('intro').classList.remove('over');
	$('instrument').classList.remove('over');
	const file = e.dataTransfer?.files[0];
	if (!$('intro').hidden) loadZip(file);
	else if (!PERSONAL && file) dropCard(file);
};

let parts: Uint8Array[] = [],
	currentFile = 0,
	offset = 0;
update();
export function begin(i: number, size: number) {
	currentFile = i;
	offset = 0;
	parts[i] = new Uint8Array(size);
}
export function push() {
	const script = document.currentScript!,
		data = script.previousElementSibling!;
	const chunk = data.textContent!;
	const dest = parts[currentFile].subarray(offset) as Uint8Array & {
		setFromBase64?: (b: string) => { written: number };
	};
	if (dest.setFromBase64) offset += dest.setFromBase64(chunk).written;
	else {
		const bytes = from64(chunk);
		dest.set(bytes);
		offset += bytes.length;
	}
	const pct = (currentFile + offset / parts[currentFile].length) * 0.36;
	loading.value = pct;
	audio.message('Reading this file · ' + Math.floor(pct * 100) + '%');
	data.remove();
	script.remove();
}
export function open() {
	try {
		if (!parts[0] || !parts[1] || offset !== parts[1].length)
			throw Error('Incomplete voice file. Check the download.');
		audio.message('Opening the model');
		startWorker();
		worker.postMessage(
			{ kind: 'load', main: parts[0], audio: parts[1] },
			parts.map((b) => b.buffer as ArrayBuffer),
		);
		parts = [];
	} catch (e) {
		fail(describe(e));
	}
}
export { promptZip };
