// Shared by the WebSocket server and the in-browser worker. Ingress
// remains synchronous even when an earlier phrase is still in inference.
import { Segmenter } from './segment.mjs';

export function openTurn(engine, { voice = engine.voice, json, audio, error, pauseMs = 180 }) {
	let current,
		timer,
		count = 0;
	function makeTurn() {
		return {
			id: ++count,
			segmenter: new Segmenter(),
			controller: new AbortController(),
			queue: [],
			pending: 0,
			seq: 0,
			samples: 0,
			busy: false,
			ending: false,
		};
	}
	function stop() {
		clearTimeout(timer);
		current?.controller.abort();
		current = undefined;
	}
	function fail(message) {
		stop();
		error(message);
	}
	async function speak(turn, text) {
		const signal = turn.controller.signal;
		const seq = ++turn.seq;
		json({ type: 'phrase', turn: turn.id, seq, text });
		await engine.synthesize({ voice, text, signal }, async (bytes) => {
			signal.throwIfAborted();
			if (!bytes.length || bytes.length % 2) throw Error('Expected whole PCM samples.');
			await audio(bytes, signal);
			turn.samples += bytes.length / 2;
		});
	}

	async function pump(turn) {
		if (turn.busy) return;
		turn.busy = true;
		try {
			while (current === turn && turn.queue.length) {
				const text = turn.queue.shift();
				await speak(turn, text);
				turn.pending -= text.length;
			}
			if (current !== turn || !turn.ending) return;
			current = undefined;
			json({ type: 'done', turn: turn.id, phrases: turn.seq, samples: turn.samples });
		} catch (e) {
			if (current === turn) fail(e.message || 'Generation failed.');
		} finally {
			turn.busy = false;
		}
	}
	function accept(turn, text, mode) {
		if (text.length + turn.pending + turn.segmenter.buffer.length > 4096)
			throw Error('Too much pending text. Wait for speech to catch up.');
		const parts = turn.segmenter.append(text, mode);
		if (parts.length + turn.queue.length > 64) throw Error('Too many queued phrases.');
		for (const part of parts) {
			turn.queue.push(part);
			turn.pending += part.length;
		}
		void pump(turn);
	}
	function receive(msg) {
		try {
			if (
				!msg ||
				typeof msg !== 'object' ||
				Array.isArray(msg) ||
				('text' in msg && typeof msg.text !== 'string') ||
				['cancel', 'flush', 'end'].some((key) => key in msg && typeof msg[key] !== 'boolean')
			)
				throw Error('Expected a text string or boolean control.');
			if (Object.keys(msg).some((k) => !['text', 'cancel', 'flush', 'end'].includes(k)))
				throw Error('Unknown field. Choose a voice in the connection URL.');
			clearTimeout(timer);
			if (msg.cancel) {
				const id = current?.id ?? count;
				stop();
				json({ type: 'cancelled', turn: id });
				return;
			}
			if (msg.text === undefined && !msg.flush && !msg.end)
				throw Error('Expected text, flush, end or cancel.');
			const turn = (current ??= makeTurn());
			if (turn.ending) throw Error('Wait for done or cancel before sending another turn.');
			turn.ending = !!msg.end || msg.text === '';
			accept(turn, msg.text ?? '', msg.flush || turn.ending ? 'flush' : 'delta');
			if (!turn.ending && turn.segmenter.buffer.length)
				timer = setTimeout(() => {
					if (current !== turn) return;
					try {
						accept(turn, '', 'pause');
					} catch (e) {
						fail(e.message);
					}
				}, pauseMs);
		} catch (e) {
			fail(e.message);
		}
	}
	return { receive, close: stop };
}
