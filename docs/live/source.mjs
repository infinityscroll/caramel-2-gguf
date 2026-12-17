// OpenAI chat-completions SSE, e.g. llama-server or Ollama's /v1.
// Decode incrementally so even a split UTF-8 character stays intact.
async function* linesOf(stream) {
	const decoder = new TextDecoder();
	let pending = '';
	for await (const bytes of stream) {
		pending += decoder.decode(bytes, { stream: true });
		const lines = pending.split(/\r?\n/);
		pending = lines.pop();
		if (pending.length > 1_000_000) throw Error('Chat event too large.');
		yield* lines;
	}
	pending += decoder.decode();
	if (pending) yield pending;
}
export async function* deltas(stream) {
	let ended = false;
	for await (const line of linesOf(stream)) {
		if (!line.startsWith('data:')) continue;
		const data = line.slice(5).trim();
		if (data === '[DONE]') return;
		if (!data) continue;
		const event = JSON.parse(data);
		if (event.error) throw Error(event.error.message || 'Chat generation failed.');
		const choice = event.choices?.[0];
		if (choice?.finish_reason) ended = true;
		const part = choice?.delta?.content;
		if (typeof part === 'string' && part) yield part;
	}
	if (!ended) throw Error('Incomplete chat stream. Expected chat-completions SSE.');
}

export async function* ask({ port, model }, prompt, signal) {
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid local LLM port.');
	const url = 'http://127.0.0.1:' + port + '/v1/chat/completions';
	const response = await fetch(url, {
		method: 'POST',
		redirect: 'error',
		credentials: 'omit',
		signal,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			model,
			stream: true,
			max_tokens: 160,
			temperature: 0,
			messages: [
				{
					role: 'system',
					content:
						'Reply in spoken English. Use short sentences and plain text. Keep it under eighty words.',
				},
				{ role: 'user', content: prompt },
			],
		}),
	});
	if (!response.ok || !response.body) throw Error('Local chat returned HTTP ' + response.status);
	yield* deltas(response.body);
}
