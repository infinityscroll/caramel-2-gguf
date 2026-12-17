import { openTurn } from './turn.mjs';
import { caramelInput } from './segment.mjs';
import { trimNatural } from './audio.mjs';
import { readCard, unpack, voices } from './reader.mjs';

export { voices };
export async function readVoice(file) {
	if (file.size > 16_000_000 || file.size < 256) throw Error('Choose an original voice PNG.');
	const card = await unpack(new Uint8Array(await file.arrayBuffer()));
	if (card?.natural) return { engine: 'natural', voice: card.natural.tone, image: card.natural.assets };
	if (card) return { engine: 'instant', voice: card.profile, weights: card.weights };
	const print = await readCard(file);
	return { engine: 'caramel', voice: print.name, print };
}

function pcm16(float) {
	const raw = new Uint8Array(float.length * 2);
	const view = new DataView(raw.buffer);
	for (let i = 0; i < float.length; i++) {
		if (!Number.isFinite(float[i])) throw Error('Non-finite speech sample.');
		view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(float[i] * 32768))), true);
	}
	return raw;
}

// The browser has its own speech worker. No loopback server or API key
// is required. Only bundled code can run. PNGs contribute validated data.
export async function openVoice({
	engine = 'natural',
	voice = 'otis',
	image,
	print,
	weights,
	audio,
	json = () => {},
	error = console.error,
	progress = () => {},
	signal,
}) {
	if (!['natural', 'instant', 'caramel'].includes(engine)) throw Error('Unknown engine.');
	const gpu = engine === 'caramel';
	const rate = gpu ? 48000 : 24000;
	const worker = new Worker(new URL('../' + engine + '.js', import.meta.url));
	let active,
		closed = false,
		previous = Promise.resolve(),
		turn;
	function close() {
		closed = true;
		turn?.close();
		worker.terminate();
		active?.reject(new DOMException('Voice closed', 'AbortError'));
		active = null;
		signal?.removeEventListener('abort', close);
	}
	function call(job, chunk) {
		return new Promise((resolve, reject) => {
			if (closed) return reject(Error('Voice closed.'));
			active = { resolve, reject, chunk };
			worker.postMessage(job);
		});
	}
	worker.onmessage = ({ data }) => {
		if (data.type === 'progress') {
			progress(data);
			return;
		}
		if (!active) {
			if (data.type === 'error') error(data.message);
			return;
		}
		if (data.type === 'chunk') {
			active.chunk?.(data.pcm);
			return;
		}
		if (data.type === 'cancelled') active.reject(new DOMException('Interrupted', 'AbortError'));
		else if (data.type === 'error') active.reject(Error(data.message));
		else active.resolve(data);
		active = null;
	};
	worker.onerror = (e) => {
		const msg = e.message || 'Speech worker failed to start.';
		if (active) active.reject(Error(msg));
		else error(msg);
		close();
	};
	try {
		signal?.throwIfAborted();
		signal?.addEventListener('abort', close, { once: true });
		if (gpu) {
			if (!print) {
				const result = await fetch(new URL('../Captain.png', import.meta.url), { signal });
				if (!result.ok) throw Error('Could not load Captain.png.');
				print = await readCard(await result.blob());
			}
			await call({ kind: 'load' });
		} else if (engine === 'instant') {
			if (!weights) {
				if (!['captain', 'ada'].includes(voice)) throw Error('Choose Captain or Ada.');
				const url = new URL(
					voice === 'ada' ? '../cards/Ada.png' : '../cards/Captain.png',
					import.meta.url,
				);
				const result = await fetch(url, { signal });
				if (!result.ok) throw Error('Could not load the voice PNG.');
				weights = (await unpack(new Uint8Array(await result.arrayBuffer()))).weights;
			}
		} else await call({ kind: 'load', voice, image });
		function synthesize({ text, signal }, write) {
			const task = previous.then(async () => {
				signal.throwIfAborted();
				const cancel = () => {
					if (gpu) worker.postMessage({ kind: 'cancel' });
				};
				signal.addEventListener('abort', cancel, { once: true });
				try {
					let chain = Promise.resolve();
					const emit = (pcm) => {
						chain = chain.then(() => {
							signal.throwIfAborted();
							return write(pcm16(pcm));
						});
						chain.catch(() => {});
					};
					const result = await call(
						engine === 'instant'
							? { text, weights }
							: {
									kind: 'speak',
									voice: gpu ? print : voice,
									text: gpu ? caramelInput(text).input : text,
									seed: 13579,
									steps: 'fast',
								},
						emit,
					);
					signal.throwIfAborted();
					if (!gpu) emit(engine === 'natural' ? trimNatural(result.pcm) : result.pcm);
					await chain;
				} finally {
					signal.removeEventListener('abort', cancel);
				}
			});
			previous = task.catch(() => {});
			return task;
		}
		turn = openTurn({ voice, synthesize }, { json, audio, error });
		// After loading, a turn can be interrupted without unloading the model.
		signal?.removeEventListener('abort', close);
		return { rate, voice, engine, receive: turn.receive, close };
	} catch (e) {
		close();
		throw e;
	}
}
