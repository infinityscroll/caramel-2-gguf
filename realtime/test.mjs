import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { Segmenter, caramelInput } from '../docs/live/segment.mjs';
import { deltas } from '../docs/live/source.mjs';
import { wavHeader, trimNatural } from '../docs/live/audio.mjs';
import { caramelEngine } from './engine.mjs';
import { createServer } from 'node:http';
import { listen } from './server.mjs';

test('arbitrary token splits, abbreviations, decimals and quotes', () => {
	const samples = ['Dr. Ada paid $3.14.', '“Yes!”', 'The U.S. office is open.', 'Half a word'];
	const line = samples.join(' ');
	for (let i = 0; i <= line.length; i++) {
		const s = new Segmenter();
		assert.deepEqual(
			[...s.append(line.slice(0, i)), ...s.append(line.slice(i)), ...s.append('', 'flush')],
			samples,
		);
	}
});
test('a nearby sentence ending takes precedence over a fixed length cut', () => {
	const s = new Segmenter();
	const text = 'One morning, the picture on the wall began to talk.';
	assert.deepEqual(s.append(text + ' '), [text]);
});
test('quiet margins retain 90 ms leading and 140 ms trailing context', () => {
	const tone = new Float32Array(24000);
	tone.fill(0.25, 6000, 18000);
	const trimmed = trimNatural(tone);
	assert.equal(trimmed.length, 2160 + 12000 + 3360);
	assert.equal(trimmed[2160], 0.25);
	assert.equal(trimmed[2160 + 11999], 0.25);
	assert.equal(trimNatural(new Float32Array(53)).length, 53);
});
test('pauses leave a partial word pending, flush commits it', () => {
	const s = new Segmenter();
	assert.deepEqual(s.append('Please can you send my tic'), []);
	assert.deepEqual(s.append('', 'pause'), ['Please can you send']);
	assert.deepEqual(s.append('ket.', 'pause'), ['my ticket.']);
	assert.deepEqual(s.append('Next', 'flush'), ['Next']);
	assert.deepEqual(s.append('', 'flush'), []);
});
test('a pause inside a decimal is safe and a long phrase keeps its final noun together', () => {
	const s = new Segmenter();
	assert.deepEqual(s.append('Pay 3.', 'pause'), []);
	assert.deepEqual(s.append('14 now. '), ['Pay 3.14 now.']);
	const part = 'and arrive at the station in time to catch the ferry across the river';
	assert.deepEqual(s.append(part + ' before the first guests '), [part]);
	assert.equal(s.buffer, 'before the first guests ');
});
test('continuous speech has bounded phrases, long single tokens fail', () => {
	const s = new Segmenter();
	const long = 'word '.repeat(65);
	const out = [...s.append(long), ...s.append('', 'flush')];
	assert.equal(out.join(' '), long.trim());
	assert.equal(out[0].split(' ').length, 9);
	assert(out.every((v) => v.length <= 160));
	assert.throws(() => s.append('a'.repeat(161)), /word exceeds/);
});

async function fixture(t, synthesize, path = '', pauseMs = 5000) {
	const engine = {
		name: 'test',
		voice: 'ada',
		voices: ['ada', 'emil'],
		rate: 24000,
		close: () => {},
		synthesize,
	};
	const service = await listen(engine, { port: 0, pauseMs });
	t.after(() => service.close());
	const socket = new WebSocket(path.startsWith('/') ? new URL(path, service.url) : service.url + path);
	const messages = [],
		readers = [];
	socket.on('message', (bytes, binary) => {
		const item = binary ? bytes : JSON.parse(bytes.toString());
		if (readers.length) readers.shift()(item);
		else messages.push(item);
	});
	const next = async () => {
		if (messages.length) return messages.shift();
		const { promise, resolve, reject } = Promise.withResolvers();
		readers.push(resolve);
		const timer = setTimeout(() => reject(Error('Missing socket message')), 2000);
		try {
			return await promise;
		} finally {
			clearTimeout(timer);
		}
	};
	await once(socket, 'open');
	const send = (msg) => socket.send(JSON.stringify(msg));
	if (!path.startsWith('/')) assert.equal((await next()).type, 'ready');
	return { send, next, socket, service };
}
test('audio before end, more text in flight, byte-exact frames, next turn', async (t) => {
	const gate = Promise.withResolvers();
	const bytes = Buffer.from(Array.from({ length: 1926 }, (_, i) => i % 256));
	const { send, next } = await fixture(
		t,
		async ({ text, voice }, write) => {
			assert.equal(voice, 'emil');
			await write(bytes.subarray(0, 3));
			await write(bytes.subarray(3, 961));
			if (text === 'One.') await gate.promise;
			await write(bytes.subarray(961));
		},
		'?voice=emil',
	);
	send({ text: 'On' });
	send({ text: 'e. ' });
	assert.deepEqual(await next(), { type: 'phrase', turn: 1, seq: 1, text: 'One.' });
	const first = await next();
	assert.equal(first.length, 960);
	send({ text: 'Two' });
	send({ end: true });
	gate.resolve();
	assert.deepEqual(Buffer.concat([first, await next(), await next()]), bytes);
	assert.deepEqual(await next(), { type: 'phrase', turn: 1, seq: 2, text: 'Two' });
	assert.deepEqual(Buffer.concat([await next(), await next(), await next()]), bytes);
	assert.deepEqual(await next(), { type: 'done', turn: 1, phrases: 2, samples: 1926 });
	send({ end: true });
	assert.equal((await next()).turn, 2);
});
test('interruption discards active output and queued text, then accepts a replacement', async (t) => {
	const gate = Promise.withResolvers();
	const calls = [];
	const { send, next } = await fixture(t, async ({ text, signal }, write) => {
		calls.push(text);
		if (text === 'Old.') {
			await write(Buffer.alloc(960, 1));
			await gate.promise;
			assert.equal(signal.aborted, true);
			await write(Buffer.alloc(960, 2));
		} else await write(Buffer.alloc(2, 3));
	});
	send({ text: 'Old. Discard me. ', end: true });
	assert.equal((await next()).text, 'Old.');
	assert.equal((await next())[0], 1);
	send({ cancel: true });
	assert.deepEqual(await next(), { type: 'cancelled', turn: 1 });
	gate.resolve();
	send({ text: 'New', end: true });
	assert.equal((await next()).text, 'New');
	assert.deepEqual(await next(), Buffer.alloc(2, 3));
	assert.equal((await next()).turn, 2);
	assert.deepEqual(calls, ['Old.', 'New']);
});
test('idle punctuation and explicit flush speak before end', async (t) => {
	const { send, next } = await fixture(t, async (_, write) => write(Buffer.alloc(8)), '', 20);
	send({ text: 'Go.' });
	assert.equal((await next()).text, 'Go.');
	assert.equal((await next()).length, 8);
	send({ text: 'Now', flush: true });
	assert.equal((await next()).text, 'Now');
	assert.equal((await next()).length, 8);
	send({ text: '' });
	assert.equal((await next()).phrases, 2);
});
test('stream-input PCM subset supports initialization, flush and final', async (t) => {
	const { send, next } = await fixture(
		t,
		async ({ voice }, write) => {
			assert.equal(voice, 'emil');
			await write(Buffer.from([1, 2, 3, 4]));
		},
		'/v1/text-to-speech/emil/stream-input?output_format=pcm_24000',
	);
	send({ text: ' ' });
	send({ text: 'Hi', flush: true });
	assert.deepEqual(await next(), { audio: 'AQIDBA==', isFinal: false });
	send({ text: '' });
	assert.deepEqual(await next(), { isFinal: true, is_final: true });
});
test('bad hosts, voices, origins, formats and non-local requests fail', async (t) => {
	const { service } = await fixture(t, async () => {});
	for (const [url, options] of [
		[service.url, { origin: 'https://elsewhere.invalid' }],
		[service.url, { headers: { Host: 'example.org' } }],
		[service.url + '?voice=nope', {}],
		[service.url + '?output_format=mp3', {}],
		[service.url + '/bad', {}],
	]) {
		const ws = new WebSocket(url, options);
		const [err] = await once(ws, 'error');
		assert.match(err.message, /403/);
	}
	assert.equal((await fetch(service.demo + 'server.mjs')).status, 404);
	assert.equal(
		(await fetch(service.demo, { headers: { Origin: 'https://elsewhere.invalid' } })).status,
		404,
	);
});
test('invalid requests and unbounded buffers fail without inference', async (t) => {
	for (const input of [
		'{',
		JSON.stringify({ text: 42 }),
		JSON.stringify({ nonsense: 'bad' }),
		JSON.stringify({ text: 'x'.repeat(4100) }),
		JSON.stringify({ text: 'Go. '.repeat(66) }),
		Buffer.from([0]),
	]) {
		let called = false;
		const { socket, next } = await fixture(t, async () => {
			called = true;
		});
		socket.send(input);
		assert.equal((await next()).type, 'error');
		assert(!called);
	}
});
test('disconnect aborts the active generation', async (t) => {
	const controller = Promise.withResolvers();
	const { send, socket, next } = await fixture(t, async ({ signal }) => {
		signal.addEventListener('abort', () => controller.resolve(), { once: true });
		await controller.promise;
	});
	send({ text: 'Hello. ' });
	await next();
	socket.terminate();
	await Promise.race([
		controller.promise,
		delay(1000, null, { ref: false }).then(() => {
			throw Error('No abort');
		}),
	]);
});

test('OpenAI SSE ignores empty deltas and joins fragmented UTF-8 without inserting spaces', async () => {
	const wire = [
		': ping',
		'data: {"choices":[{"delta":{"role":"assistant"}}]}',
		'',
		'data: {"choices":[{"delta":{"content":"Café"}}]}',
		'',
		'data: {"choices":[{"delta":{"content":" in Paris."}}]}',
		'',
		'data: [DONE]',
	].join('\r\n');
	const bytes = Array.from(Buffer.from(wire), (byte) => Uint8Array.of(byte));
	assert.deepEqual(await Array.fromAsync(deltas(bytes)), ['Café', ' in Paris.']);
	await assert.rejects(Array.fromAsync(deltas([Buffer.from('data: {"choices":[]}')])), /Incomplete/);
	await assert.rejects(
		Array.fromAsync(deltas([Buffer.from('data: {"error":{"message":"No model"}}')])),
		/No model/,
	);
});
test('Caramel streaming bridge forwards PCM chunks before HTTP finishes', async (t) => {
	const gate = Promise.withResolvers();
	const first = Promise.withResolvers();
	const bytes = Buffer.from([1, 2, 3, 4]);
	let reqBody;
	const server = createServer(async (req, res) => {
		const chunks = [];
		for await (const b of req) chunks.push(b);
		reqBody = JSON.parse(Buffer.concat(chunks));
		res.writeHead(200, { 'Content-Type': 'audio/pcm;rate=48000;bits=16;channels=1' });
		res.write(bytes.subarray(0, 2));
		await gate.promise;
		res.end(bytes.subarray(2));
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => {
		gate.resolve();
		server.closeAllConnections();
		server.close();
	});
	const e = caramelEngine(server.address().port);
	const frames = [];
	const result = e.synthesize(
		{ text: 'before the first guests', voice: 'ada', signal: AbortSignal.timeout(3000) },
		async (b) => {
			frames.push(b);
			first.resolve();
		},
	);
	await Promise.race([first.promise, result]);
	assert.equal(frames.length, 1);
	assert.equal(reqBody.input, 'Before the first guests,');
	assert.equal(reqBody.voice, 'ada');
	assert.equal(reqBody.response_format, 'pcm');
	assert.equal(reqBody.stream_format, 'audio');
	assert.equal(caramelInput('Please wait.').input, 'Please wait.');
	assert.equal(caramelInput('iPhone').input, 'iPhone,');
	gate.resolve();
	await result;
	assert.deepEqual(Buffer.concat(frames), bytes);
});
test('WAV header has lengths for mono PCM16', () => {
	const data = Buffer.from(wavHeader(48000, 1920));
	assert.equal(data.toString('ascii', 0, 4), 'RIFF');
	assert.equal(data.readUInt32LE(4), 1956);
	assert.equal(data.readUInt16LE(22), 1);
	assert.equal(data.readUInt32LE(24), 48000);
	assert.equal(data.readUInt32LE(28), 96000);
	assert.equal(data.readUInt32LE(40), 1920);
	assert.throws(() => wavHeader(48000, 3));
});
