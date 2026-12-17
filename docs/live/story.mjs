// Demand-driven text generation. A request for the next sentence advances
// the same language-model cache. No word timer or prerecorded continuation.
export function createWriter() {
	const worker = new Worker(new URL('./story/worker.mjs', import.meta.url), { type: 'module' });
	let pending;
	function close() {
		worker.terminate();
		pending?.reject(new DOMException('Interrupted', 'AbortError'));
		pending = null;
	}
	function call(request, onText, onProgress) {
		return new Promise((resolve, reject) => {
			if (pending) throw Error('A story request is already running.');
			pending = { resolve, reject, onText, onProgress };
			worker.postMessage(request);
		});
	}
	worker.onerror = (e) => {
		pending?.reject(Error(e.message || 'The story model is unavailable.'));
		close();
	};
	worker.onmessage = ({ data }) => {
		if (!pending) return;
		try {
			if (data.type === 'progress') {
				pending.onProgress?.({ ...data, label: 'Loading story model' });
				return;
			}
			if (data.type === 'delta') {
				pending.onText(data.text);
				return;
			}
			if (data.type === 'error') throw Error(data.message);
			pending.resolve(data.type === 'boundary');
		} catch (e) {
			pending?.reject(e);
		}
		pending = null;
	};
	return {
		load: (progress) => call({ kind: 'load' }, null, progress),
		start: (prompt, seed, onText) => call({ kind: 'start', prompt, seed, max: 72 }, onText),
		next: (onText) => call({ kind: 'next' }, onText),
		close,
	};
}
