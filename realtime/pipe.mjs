// stdin -> text deltas -> WebSocket -> streamed PCM stdout or a WAV.
// Keep the receive handler live even when stdin pauses between tokens.
import { parseArgs } from 'node:util';
import { open, unlink } from 'node:fs/promises';
import { WebSocket } from 'ws';
import { wavHeader } from '../docs/live/audio.mjs';
import { deltas, ask } from '../docs/live/source.mjs';

const { values: args } = parseArgs({
	options: {
		port: { type: 'string', default: '8765' },
		voice: { type: 'string' },
		out: { type: 'string' },
		raw: { type: 'boolean' },
		openai: { type: 'boolean' },
		ask: { type: 'string' },
		'llm-port': { type: 'string', default: '8080' },
		model: { type: 'string', default: 'local' },
	},
});
const port = Number(args.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid WebSocket port.');
if (!!args.out === !!args.raw) throw Error('Use --out speech.wav or --raw for streaming PCM on stdout.');
if (args.openai && args.ask) throw Error('Choose stdin or --ask.');
const url = new URL('ws://127.0.0.1:' + port + '/v1/tts');
if (args.voice) url.searchParams.set('voice', args.voice);
const socket = new WebSocket(url);
const clock = () => Math.round(performance.now());
const sent = (msg) => socket.send(JSON.stringify(msg));
const controller = new AbortController();
const done = Promise.withResolvers();
const started = clock();
let sink,
	rate,
	bytes = 0,
	firstInput,
	lastInput,
	firstPCM,
	phrases = 0,
	deltasSent = 0,
	closed = false,
	frameCount = 0;
let writes = Promise.resolve(),
	complete = false;
function fail(e) {
	if (closed) return;
	closed = true;
	done.reject(e);
	controller.abort();
	socket.terminate();
	process.stdin.destroy();
}
async function* stdin() {
	process.stdin.setEncoding('utf8');
	for await (const text of process.stdin) yield text;
}
async function feed() {
	const parts = args.ask
		? ask({ port: Number(args['llm-port']), model: args.model }, args.ask, controller.signal)
		: args.openai
			? deltas(process.stdin)
			: stdin();
	for await (const text of parts) {
		if (closed) return;
		if (!text) continue;
		firstInput ??= clock();
		lastInput = clock();
		if (args.ask || args.openai) process.stderr.write(text);
		// Preserve spaces, including space-prefixed and partial tokens.
		for (const part of text.match(/[\s\S]{1,1024}/gu) ?? []) {
			sent({ text: part });
			deltasSent++;
		}
	}
	if (closed) return;
	if (firstInput === undefined) throw Error('No text received.');
	if (args.ask || args.openai) process.stderr.write('\n');
	sent({ end: true });
}
socket.on('error', fail);
socket.once('close', () => fail(Error('Socket closed before all audio arrived.')));
socket.on('message', (data, binary) => {
	if (closed) return;
	if (binary) {
		firstPCM ??= clock();
		bytes += data.length;
		frameCount++;
		if (args.raw) {
			if (!process.stdout.write(data)) {
				socket.pause();
				process.stdout.once('drain', () => socket.resume());
			}
		} else {
			writes = writes.then(() => sink.writeFile(data));
			writes.catch(fail);
		}
		return;
	}
	const msg = JSON.parse(data);
	if (msg.type === 'error') return fail(Error(msg.message));
	if (msg.type === 'ready') {
		rate = msg.sample_rate;
		console.error(msg.engine + ' · ' + msg.voice + ' · mono PCM16 LE · ' + rate + ' Hz');
		(async () => {
			if (args.out) {
				sink = await open(args.out, 'wx');
				await sink.writeFile(wavHeader(rate, 0));
			}
			await feed();
		})().catch(fail);
	}
	if (msg.type === 'phrase') phrases++;
	if (msg.type === 'done') {
		if (!bytes || msg.samples * 2 !== bytes)
			return fail(Error('No playable speech or incomplete audio.'));
		closed = true;
		done.resolve(clock());
		socket.close();
	}
});
process.stdout.on('error', fail);
process.once('SIGINT', () => {
	if (socket.readyState === WebSocket.OPEN) sent({ cancel: true });
	fail(Error('Interrupted.'));
});
try {
	const finished = await done.promise;
	await writes;
	if (sink) {
		const header = wavHeader(rate, bytes);
		const result = await sink.write(header, 0, header.length, 0);
		if (result.bytesWritten !== header.length) throw Error('Could not write the WAV header.');
	}
	complete = true;
	console.error(
		JSON.stringify({
			rate,
			phrases,
			frames: frameCount,
			text_deltas: deltasSent,
			first_text_ms: firstInput - started,
			first_pcm_ms: firstPCM - started,
			last_text_ms: lastInput - started,
			first_text_to_pcm_ms: firstPCM - firstInput,
			overlap: firstPCM < lastInput,
			done_ms: finished - started,
			audio_ms: Math.round((bytes * 500) / rate),
		}),
	);
} catch (e) {
	console.error(e.message);
	process.exitCode = 1;
} finally {
	await writes.catch(() => {});
	await sink?.close();
	if (sink && !complete) await unlink(args.out).catch(() => {});
	if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
}
