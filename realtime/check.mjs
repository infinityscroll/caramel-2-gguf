// A repeatable end-to-end test against the real model and a real loopback
// socket. The input clock here is synthetic. See pipe.mjs for a live LLM.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { WebSocket } from 'ws';
import { engineOptions, openEngine, listen } from './server.mjs';
import { wavHeader } from '../docs/live/audio.mjs';

const { values: args } = parseArgs({
	options: { ...engineOptions, out: { type: 'string' }, repeat: { type: 'string', default: '1' } },
});
const repeat = Number(args.repeat);
if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20) throw Error('Use --repeat 1 through 20.');
const engine = await openEngine(args);
const service = await listen(engine, { port: 0 });
const socket = new WebSocket(service.url);
const send = (msg) => socket.send(JSON.stringify(msg));
const sample =
	'The train leaves in ten minutes. I saved you a seat by the window. We can watch the sun rise over the mountains.';
const chunks = sample.match(/.{1,4}/g);
const all = [];
let receive;
socket.on('message', (data, binary) => {
	if (binary) receive?.(data);
	else {
		const msg = JSON.parse(data);
		if (msg.type === 'error') throw Error(msg.message);
		if (msg.type !== 'ready') receive?.(msg);
	}
});
const clock = () => performance.now();
const ms = (n) => Math.round(n);
const deadline = setTimeout(
	() => {
		console.error('Test timed out.');
		process.exit(1);
	},
	120000 * (repeat + 1),
);
async function turn(warm = false) {
	const frames = [],
		phrases = [];
	const done = Promise.withResolvers();
	const start = clock();
	let first,
		voiceAt,
		last,
		bytes = 0,
		expected,
		underrun = 0,
		peak = 0;
	receive = (data) => {
		const time = clock() - start;
		if (Buffer.isBuffer(data)) {
			assert(data.length > 0 && data.length % 2 === 0 && data.length <= (engine.rate * 2) / 50);
			first ??= time;
			expected ??= time + 100;
			if (time > expected) {
				underrun += time - expected;
				expected = time;
			}
			for (let i = 0; i < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
			if (peak > 328) voiceAt ??= time;
			expected += (data.length / 2 / engine.rate) * 1000;
			frames.push(data);
			bytes += data.length;
		} else if (data.type === 'phrase') phrases.push({ at: ms(time), text: data.text });
		else if (data.type === 'done') done.resolve(data);
	};
	if (warm) send({ text: 'Good morning.', end: true });
	else {
		for (const [i, text] of chunks.entries()) {
			if (i) await delay(70);
			send({ text });
		}
		last = clock() - start;
		send({ end: true });
	}
	const result = await done.promise;
	const elapsed = clock() - start;
	assert.equal(result.samples, bytes / 2);
	assert(peak > 328, 'No speech above -40 dBFS');
	if (warm) return;
	assert.equal(phrases.map((p) => p.text).join(' '), sample);
	const stats = {
		engine: engine.name,
		voice: engine.voice,
		rate: engine.rate,
		first_phrase_ms: phrases[0].at,
		first_pcm_ms: ms(first),
		first_above_minus40db_ms: ms(voiceAt),
		last_text_ms: ms(last),
		done_ms: ms(elapsed),
		audio_ms: ms((bytes * 500) / engine.rate),
		frames: frames.length,
		underrun_with_100ms_lead_ms: ms(underrun),
		overlap: voiceAt < last,
		phrases,
	};
	all.push(stats);
	console.log(JSON.stringify(stats));
	if (args.out) await writeFile(args.out, Buffer.concat([wavHeader(engine.rate, bytes), ...frames]));
}
async function interrupt() {
	const done = Promise.withResolvers();
	let cancelAt,
		ackAt,
		samples = 0,
		started = false;
	receive = (data) => {
		if (Buffer.isBuffer(data)) {
			if (!cancelAt) {
				cancelAt = clock();
				send({ cancel: true });
			} else if (ackAt) {
				assert(started, 'Stale audio after cancel');
				samples += data.length / 2;
			}
		} else if (data.type === 'cancelled') {
			ackAt = clock();
			send({ text: 'New direction.', end: true });
		} else if (data.type === 'phrase' && ackAt) {
			assert.equal(data.text, 'New direction.');
			started = true;
		} else if (data.type === 'done') done.resolve(data);
	};
	send({ text: 'Let me read a long message for you. This should be discarded. ' });
	const result = await done.promise;
	assert.equal(result.samples, samples);
	assert(samples > 0);
	assert.equal(result.phrases, 1);
	console.log(
		JSON.stringify({
			cancel_ack_ms: ms(ackAt - cancelAt),
			reused_socket: true,
			replacement_samples: samples,
		}),
	);
}
try {
	await once(socket, 'open');
	await turn(true);
	for (let i = 0; i < repeat; i++) await turn();
	await interrupt();
	if (all.some((m) => !m.overlap)) console.warn('Speech came after the final text on at least one run.');
} finally {
	clearTimeout(deadline);
	socket.terminate();
	await service.close();
}
