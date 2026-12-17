import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { caramelInput } from '../docs/live/segment.mjs';
import { trimNatural } from '../docs/live/audio.mjs';

const read = (path) => readFile(new URL('../' + path, import.meta.url));
const json = async (path) => JSON.parse((await read(path)).toString('utf8'));

async function smallVoice(voice, record) {
	const png = await read('docs/cards/' + voice[0].toUpperCase() + voice.slice(1) + '.png');
	for (let offset = 8; offset + 12 <= png.length;) {
		const length = png.readUInt32BE(offset);
		const end = offset + 8 + length;
		if (end + 4 > png.length) break;
		if (png.toString('ascii', offset + 4, offset + 8) === 'caRM' && length >= record.size) {
			const data = png.subarray(end - record.size, end);
			if (createHash('sha256').update(data).digest('hex') === record.sha256)
				return Uint8Array.from(data);
		}
		offset = end + 4;
	}
	throw Error('Invalid built-in voice card.');
}

// One request at a time on a warm model. A cancelled request keeps its
// place only until the active inference returns. Its output is discarded.
function serialized(synthesize) {
	let previous = Promise.resolve();
	return (job, write) => {
		const run = previous.then(async () => {
			job.signal.throwIfAborted();
			await synthesize(job, write);
		});
		previous = run.catch(() => {});
		return run;
	};
}

function workerClient(engine) {
	const w = new Worker(new URL('./cpu.mjs', import.meta.url), { workerData: engine });
	let active, failure;
	function fail(error) {
		failure = error;
		active?.reject(error);
		active = undefined;
	}
	w.on('error', fail);
	w.on('exit', () => fail(Error('CPU speech engine stopped. Restart the server.')));
	w.on('message', (data) => {
		if (!active || data.type === 'progress') return;
		if (data.type === 'error') active.reject(Error(data.message));
		else active.resolve(data);
		active = undefined;
	});
	return {
		call(payload, transfer = []) {
			return new Promise((resolve, reject) => {
				if (failure) return reject(failure);
				if (active) return reject(Error('Concurrent worker requests.'));
				active = { resolve, reject };
				w.postMessage(payload, transfer);
			});
		},
		close: () => w.terminate(),
	};
}

export async function cpuEngine(kind) {
	if (!['natural', 'instant'].includes(kind)) throw Error('Choose natural or instant.');
	const worker = workerClient(kind);
	const natural = kind === 'natural';
	let voices;
	const weights = new Map();
	try {
		if (natural) {
			voices = (await json('web/natural/manifest.json')).voices;
			const assets = {};
			for (const name of ['english', 'dictionary', 'runtime', ...voices]) {
				const key = name + '.bin';
				assets[key] = Uint8Array.from(await read('docs/natural/' + key)).buffer;
			}
			await worker.call({ kind: 'load', assets }, Object.values(assets));
		} else {
			const records = await json('web/player/voices.json');
			voices = ['captain', 'ada'];
			for (const voice of voices) weights.set(voice, await smallVoice(voice, records[voice]));
		}
		const voice = natural ? 'otis' : 'captain';
		const synthesize = serialized(async ({ text, voice, signal }, write) => {
			const result = await worker.call(
				natural ? { kind: 'speak', text, voice } : { text, weights: weights.get(voice) },
			);
			signal.throwIfAborted();
			if (result.type !== 'audio' || result.sampleRate !== 24000 || !result.pcm?.length)
				throw Error('Expected 24 kHz speech.');
			const pcm = natural ? trimNatural(result.pcm) : result.pcm;
			const data = Buffer.alloc(pcm.length * 2);
			for (let i = 0; i < pcm.length; i++)
				data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32768))), i * 2);
			await write(data);
		});
		return { name: kind, rate: 24000, voices, voice, synthesize, close: worker.close };
	} catch (e) {
		await worker.close();
		throw e;
	}
}

export function caramelEngine(port, steps = 5, voices = ['ada', 'emil', 'sage']) {
	if (!Number.isInteger(port) || port < 1 || port > 65535 || ![5, 10].includes(steps))
		throw Error('Invalid Caramel port or flow step count.');
	const url = 'http://127.0.0.1:' + port + '/v1/audio/speech';
	const synthesize = serialized(async ({ text, voice, signal }, write) => {
		const stop = new AbortController();
		try {
			const response = await fetch(url, {
				method: 'POST',
				redirect: 'error',
				headers: { 'Content-Type': 'application/json' },
				signal: AbortSignal.any([signal, stop.signal, AbortSignal.timeout(120000)]),
				body: JSON.stringify({
					...caramelInput(text),
					voice,
					model: 'caramel-2',
					response_format: 'pcm',
					stream_format: 'audio',
					flow_steps: steps,
					cfg_scale: 2,
					n_predict: 256,
				}),
			});
			if (!response.ok || !response.body) throw Error('Caramel returned HTTP ' + response.status);
			const mime = response.headers.get('content-type') || '';
			if (!/^audio\/pcm\b/i.test(mime) || !/\brate=48000\b/i.test(mime) || !/\bbits=16\b/i.test(mime))
				throw Error('Expected 48 kHz PCM16. Check the llama.cpp server version.');
			let size = 0;
			for await (const chunk of response.body) {
				signal.throwIfAborted();
				size += chunk.length;
				if (size > 48000 * 2 * 120) throw Error('Caramel output limit reached.');
				await write(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.length));
			}
			if (!size || size % 2) throw Error('Incomplete PCM from Caramel.');
		} catch (e) {
			if (!signal.aborted && e.message === 'fetch failed')
				throw Error('Start Caramel-2 Desktop or check the local speech server on port ' + port + '.');
			throw e;
		} finally {
			stop.abort();
		}
	});
	return { name: 'caramel', rate: 48000, voice: voices[0], voices, synthesize, close: () => {} };
}
