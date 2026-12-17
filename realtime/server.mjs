import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { setTimeout as delay, setImmediate as yieldIO } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { openTurn } from '../docs/live/turn.mjs';
import { caramelEngine, cpuEngine } from './engine.mjs';

const host = '127.0.0.1';
const frameMs = 20;

function session(ws, engine, { voice, base64, pauseMs, chat, story }) {
	const json = (data) => {
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
	};
	if (!base64)
		json({
			type: 'ready',
			engine: engine.name,
			voice,
			voices: engine.voices,
			chat,
			story,
			sample_rate: engine.rate,
			format: 'pcm_s16le',
			channels: 1,
			frame_ms: frameMs,
		});

	function fail(message) {
		json({ type: 'error', message });
		turn.close();
		ws.close(1008, 'Stream rejected');
	}
	async function write(pcm, signal) {
		const start = performance.now();
		while (ws.bufferedAmount > 128 * 1024) {
			if (performance.now() - start > 5000) throw Error('Audio client stopped reading.');
			await delay(8, undefined, { signal });
		}
		signal.throwIfAborted();
		if (ws.readyState !== WebSocket.OPEN) throw Error('Disconnected.');
		if (base64) json({ audio: pcm.toString('base64'), isFinal: false });
		else ws.send(pcm);
	}
	const framed = {
		...engine,
		async synthesize(job, send) {
			const size = (engine.rate * 2 * frameMs) / 1000;
			let carry = Buffer.alloc(0),
				frames = 0;
			await engine.synthesize(job, async (bytes) => {
				const chunk = carry.length ? Buffer.concat([carry, bytes]) : bytes;
				let offset = 0;
				for (; offset + size <= chunk.length; offset += size) {
					if (++frames % 16 === 0) await yieldIO();
					await send(chunk.subarray(offset, offset + size));
				}
				carry = chunk.subarray(offset);
			});
			if (carry.length) await send(carry);
		},
	};
	const turn = openTurn(framed, {
		voice,
		pauseMs,
		error: fail,
		audio: write,
		json(msg) {
			if (!base64 || msg.type === 'cancelled') json(msg);
			else if (msg.type === 'done') {
				json({ isFinal: true, is_final: true });
				ws.close(1000);
			}
		},
	});
	ws.on('error', turn.close);
	ws.once('close', turn.close);
	ws.on('message', (raw, binary) => {
		if (ws.readyState !== WebSocket.OPEN) return;
		if (binary) return fail('Expected JSON text input.');
		let msg;
		try {
			msg = JSON.parse(raw.toString());
		} catch {
			return fail('Invalid JSON.');
		}
		if (base64 && msg && typeof msg === 'object')
			msg = Object.fromEntries(
				Object.entries(msg).filter(([key]) => ['text', 'flush', 'cancel', 'end'].includes(key)),
			);
		turn.receive(msg);
	});
}

// Only the local demo may open a socket from a browser. A CLI client may
// omit Origin. No client can select a backend host, path or model file.
export async function listen(engine, { port = 8765, pauseMs = 180, chat } = {}) {
	if (chat && (!Number.isInteger(chat.port) || chat.port < 1 || chat.port > 65535))
		throw Error('Choose a valid local LLM port.');
	const chatOrigin = chat ? ' http://127.0.0.1:' + chat.port : '';
	const story = existsSync(new URL('../docs/live/story/story.bin', import.meta.url));
	const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16384 });
	const allowed = (req) => {
		const authority = req.headers.host;
		return (
			[host, 'localhost'].some((h) => authority === h + ':' + server.address()?.port) &&
			(!req.headers.origin || req.headers.origin === 'http://' + authority)
		);
	};
	const files = new Map([
		['/', ['index.html', 'text/html; charset=utf-8']],
		...['player', 'audio', 'source', 'meter'].map((name) => [
			'/' + name + '.mjs',
			[name + '.mjs', 'text/javascript; charset=utf-8'],
		]),
		['/style.css', ['style.css', 'text/css; charset=utf-8']],
		['/mark.svg', ['../mark.svg', 'image/svg+xml']],
		['/fonts/geist.woff2', ['../fonts/geist.woff2', 'font/woff2']],
	]);
	if (story) {
		files.set('/story.mjs', ['story.mjs', 'text/javascript; charset=utf-8']);
		files.set('/story/worker.mjs', ['story/worker.mjs', 'text/javascript; charset=utf-8']);
		files.set('/story/story.bin', ['story/story.bin', 'application/octet-stream']);
	}
	const server = createServer(async (req, res) => {
		const item = files.get(req.url);
		if (req.method !== 'GET' || !allowed(req) || !item) {
			res.writeHead(404);
			res.end();
			return;
		}
		try {
			const data = await readFile(new URL('../docs/live/' + item[0], import.meta.url));
			res.writeHead(200, {
				'Content-Type': item[1],
				'Cache-Control': 'no-store',
				'X-Content-Type-Options': 'nosniff',
				'Referrer-Policy': 'no-referrer',
				'Content-Security-Policy':
					"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self' ws://" +
					req.headers.host +
					chatOrigin +
					"; base-uri 'none'; frame-ancestors 'none'",
			});
			res.end(
				req.url === '/' ? data.toString().replace('data-mode="browser"', 'data-mode="socket"') : data,
			);
		} catch {
			res.writeHead(500);
			res.end('Local demo asset missing.');
		}
	});
	server.on('upgrade', (req, socket, head) => {
		const deny = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
		if (!allowed(req) || wss.clients.size >= 8 || !req.url.startsWith('/') || req.url.startsWith('//'))
			return deny();
		let url;
		try {
			url = new URL(req.url, 'http://' + req.headers.host);
		} catch {
			return deny();
		}
		const compat = /^\/v1\/text-to-speech\/([a-z]+)\/stream-input$/.exec(url.pathname);
		if (!compat && url.pathname !== '/v1/tts') return deny();
		const voice = compat?.[1] ?? url.searchParams.get('voice') ?? engine.voice;
		const format = url.searchParams.get('output_format');
		if (!engine.voices.includes(voice) || (format !== null && format !== 'pcm_' + engine.rate))
			return deny();
		wss.handleUpgrade(req, socket, head, (ws) =>
			session(ws, engine, { voice, base64: !!compat, pauseMs, chat, story }),
		);
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, host, resolve);
	});
	const authority = host + ':' + server.address().port;
	return {
		url: 'ws://' + authority + '/v1/tts',
		demo: 'http://' + authority + '/',
		async close() {
			for (const client of wss.clients) client.terminate();
			wss.close();
			await new Promise((resolve) => server.close(resolve));
			await engine.close();
		},
	};
}

export const engineOptions = {
	instant: { type: 'boolean' },
	'caramel-port': { type: 'string' },
	steps: { type: 'string' },
};
export async function openEngine(args) {
	if (args['caramel-port'] !== undefined) {
		if (args.instant) throw Error('Choose one speech engine.');
		return caramelEngine(Number(args['caramel-port']), Number(args.steps ?? 5));
	}
	if (args.steps !== undefined) throw Error('--steps needs --caramel-port.');
	return cpuEngine(args.instant ? 'instant' : 'natural');
}
async function main() {
	const { values: args } = parseArgs({
		options: {
			...engineOptions,
			port: { type: 'string', default: '8765' },
			'llm-port': { type: 'string' },
			model: { type: 'string', default: 'local' },
			open: { type: 'boolean' },
		},
	});
	const chat =
		args['llm-port'] !== undefined ? { port: Number(args['llm-port']), model: args.model } : undefined;
	const port = Number(args.port);
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Choose a valid port.');
	const engine = await openEngine(args);
	try {
		const service = await listen(engine, { port, chat });
		console.log(
			'Caramel Live · ' +
				engine.name +
				' · ' +
				engine.rate +
				' Hz\n' +
				service.demo +
				'\n' +
				service.url,
		);
		console.log('Voices: ' + engine.voices.join(', ') + '\nPress Ctrl+C to stop.');
		if (args.open) {
			const [app, ...params] =
				process.platform === 'darwin'
					? ['open']
					: process.platform === 'win32'
						? ['rundll32.exe', 'url.dll,FileProtocolHandler']
						: ['xdg-open'];
			execFile(app, [...params, service.demo], (error) => {
				if (error) console.error('Open ' + service.demo + ' in a browser.');
			});
		}
		const shutdown = () => service.close().catch((e) => console.error(e.message));
		process.once('SIGINT', shutdown);
		process.once('SIGTERM', shutdown);
	} catch (e) {
		await engine.close();
		throw e;
	}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
	main().catch((e) => {
		console.error(e.message);
		process.exitCode = 1;
	});
