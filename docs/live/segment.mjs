// LLM deltas can bisect both a word and a UTF-16 character. Keep their
// original boundaries invisible to the speaker and wait for a stable word.
const short = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|jr|st|rev|vs|e\.g|i\.e|etc|[a-z]|(?:[a-z]\.)+[a-z])\.$/i;
const voiceable = /[a-z0-9]/i;
const connector =
	/^(?:and|but|because|when|while|before|after|so|which|until|unless|though|where|then)$/i;
const needsNext =
	/^(?:an?|the|of|for|from|to|by|in|on|at|with|your|this|my|our|his|her|their|first|second|last|very|will|can|could|would|should|is|was|are|were)$/i;
export const maxPhrase = 160;

// Caramel can swallow words when a stream cuts an unpunctuated clause.
// Give the synthesizer a soft pause. Preserve the exact transcript on the wire.
export function caramelInput(text) {
	if (!/[a-z0-9]$/i.test(text)) return { input: text, seed: 42 };
	const start = text.replace(/^[a-z](?=[a-z]*\b)/, (c) => c.toUpperCase());
	return { input: start + ',', seed: 13579 };
}

function take(buffer, first, mode) {
	const target = first ? 9 : 17;
	const minClause = first ? 4 : 7;
	let last = 0,
		words = 0,
		clauseEnd = 0,
		safeEnd = 0;
	const split = () => clauseEnd || safeEnd || last;
	for (const m of buffer.matchAll(/\S+/gu)) {
		const word = m[0],
			stop = m.index + word.length;
		if (stop > maxPhrase) {
			if (!last) throw Error('A word exceeds the 160 character limit.');
			return split();
		}
		const tail = stop === buffer.length;
		const token = word.replace(/["'”’)\]}]+$/u, '');
		const terminal = /[.?!…]$/.test(token) && !short.test(token);
		const clause = /[,;:—–]$/.test(token);
		if (
			tail &&
			mode !== 'flush' &&
			!(mode === 'pause' && (terminal || clause) && !/\d[.,]$/.test(token))
		)
			break;
		// Look back for a clause once we hit the latency budget. Splitting
		// just before a connector is less jarring than ending on "the".
		if (words >= Math.ceil(target * 0.6) && connector.test(token)) clauseEnd = last;
		if (voiceable.test(word)) words++;
		last = stop;
		if (!connector.test(token) && !needsNext.test(token) && !short.test(token)) safeEnd = last;
		const blankLine = /^\s*?\n\s*\n/.test(buffer.slice(stop));
		if (words && (terminal || blankLine || (clause && words >= minClause))) return stop;
		if (words >= target && mode !== 'flush' && !short.test(token)) {
			// If this delta already contains the next few words, keep a
			// nearby sentence ending. Do not wait for unseen text.
			const ahead = buffer.slice(stop, maxPhrase);
			if (!/^\s+(?:\S+\s+){0,3}\S+[.?!…]["'”’)\]}]*(?=\s|$)/u.test(ahead)) return split();
		}
	}
	if (mode === 'flush') return buffer.length;
	if (mode === 'pause' && words >= minClause && last && !short.test(buffer.slice(0, last)))
		return safeEnd || last;
	return 0;
}

export class Segmenter {
	buffer = '';
	first = true;
	append(delta, mode = 'delta') {
		if (typeof delta !== 'string') throw Error('Expected a string in text.');
		this.buffer += delta;
		const ready = [];
		for (;;) {
			this.buffer = this.buffer.trimStart();
			const n = take(this.buffer, this.first, mode);
			if (!n) break;
			const part = this.buffer.slice(0, n).replace(/\s+/gu, ' ').trim();
			this.buffer = this.buffer.slice(n);
			if (voiceable.test(part)) {
				ready.push(part);
				this.first = false;
			}
		}
		return ready;
	}
}
