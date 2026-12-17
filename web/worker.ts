/** The entire engine runs in this dedicated worker, including voice fitting. */
import { openVoice, type CustomVoice } from './runtime';
import { voices } from './text';
import type { Gguf } from './gpu/weights';

type Pair = { main: Uint8Array; audio: Uint8Array };
type Progress = (portion: number, label: string) => void;
declare const CarG: {
	parse(b: Uint8Array): Gguf;
	save(a: Gguf, b: Gguf, voice: CustomVoice): Promise<Pair>;
};
declare const CarZ: { open(b: Blob, report: Progress): Promise<Pair> };
declare const CarVoice: (
	wasm: WebAssembly.Instance,
	a: Gguf,
	b: Gguf,
	report: Progress,
) => (pcm: Float32Array | Uint8Array) => Omit<CustomVoice, 'name'>;
declare const Assets: { simd: string; strict: string; personal: string };
const post = (message: unknown, transfer: Transferable[] = []) =>
	self.postMessage(message, { transfer });
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const update: Progress = (portion, label) => post({ type: 'progress', portion, label });

let session: Awaited<ReturnType<typeof openVoice>> | undefined;
let original: Pair, backbone: Gguf, decoder: Gguf, custom: CustomVoice | undefined;
let busy = false,
	controller: AbortController | undefined;
type Job =
	| { kind: 'load'; file?: File; main: Uint8Array; audio: Uint8Array }
	| { kind: 'compile'; name: string; pcm: Float32Array | Uint8Array }
	| { kind: 'speak'; text: string; voice: number; steps: 'fast' | 10; seed: number }
	| { kind: 'cancel' }
	| { kind: 'forget' }
	| { kind: 'export'; format: 'page' | 'pair' | 'card'; voice: number };

async function load(job: Extract<Job, { kind: 'load' }>) {
	if (original) throw Error('Reopen the file before loading another model.');
	const start = job.file ? 0.7 : 0;
	const pair = job.file
		? await CarZ.open(job.file, (n, s) => update(start * n, s))
		: { main: job.main, audio: job.audio };
	const a = CarG.parse(pair.main),
		b = CarG.parse(pair.audio);
	const names = voices(a).map((v) => v.name);
	const id = (g: Gguf) => new TextDecoder().decode(g.fields.get('caramel.pair_id')!.raw.slice(-16));
	if (!/^[a-f0-9]{16}$/.test(id(a)) || id(a) !== id(b))
		throw Error('These two GGUF models do not match.');
	const studio = b.tensors.has('caramel.original_fusion.weight');
	original = pair;
	backbone = a;
	decoder = b;
	try {
		session = await openVoice(
			a,
			b,
			(n) => update(start + (1 - start) * n, 'Loading the voice engine'),
			(message) => post({ type: 'lost', message }),
		);
		post({ type: 'ready', names, studio, id: id(a) });
	} catch (e) {
		// There is still value in the two files on computers without WebGPU.
		post({
			type: 'ready',
			names,
			studio,
			id: id(a),
			unavailable: e instanceof Error ? e.message : String(e),
		});
	}
}
function forget() {
	session?.forget();
	custom?.fusion.fill(0);
	custom?.embeddings.fill(0);
	custom = undefined;
}
async function compile(job: Extract<Job, { kind: 'compile' }>) {
	if (!decoder.tensors.has('caramel.original_fusion.weight'))
		throw Error('A personal file has one fixed voice.');
	if (!/^[a-z][a-z0-9_-]{0,23}$/.test(job.name) || job.name === 'reference')
		throw Error('Choose a voice name.');
	if (voices(backbone).some((v) => v.name === job.name))
		throw Error('That name belongs to a built-in voice.');
	update(0, 'Preparing the voice encoder');
	const simd = decode(Assets.simd);
	const { instance } = await WebAssembly.instantiate(
		WebAssembly.validate(simd) ? simd : decode(Assets.strict),
	);
	const fit = CarVoice(instance, backbone, decoder, update);
	// A decoded card has already passed its PNG, format, dimension, hash,
	// name and Q4 scale checks. It follows the same calibration as a recording.
	const { embeddings, fusion } = fit(job.pcm);
	forget();
	custom = { name: job.name, embeddings, fusion };
	if (job.pcm !== embeddings) job.pcm.fill(0);
	post({ type: 'voice', name: job.name });
}
async function speak(job: Extract<Job, { kind: 'speak' }>) {
	if (!session) throw Error('This device could not open WebGPU.');
	const speaker = job.voice < 0 ? custom : job.voice;
	if (speaker === undefined) throw Error('Choose a voice.');
	controller = new AbortController();
	const result = await session.speak(
		job.text,
		job.seed,
		job.steps,
		controller.signal,
		(pcm, n) => {
			post({ type: 'chunk', pcm, n }, [pcm.buffer]);
		},
		speaker,
	);
	post({ type: 'audio', ...result }, [result.pcm.buffer]);
}
function base64(b: Uint8Array) {
	const platform = b as Uint8Array & { toBase64?: () => string };
	if (platform.toBase64) return platform.toBase64();
	const parts: string[] = [];
	for (let i = 0; i < b.length; i += 16384) parts.push(String.fromCharCode(...b.subarray(i, i + 16384)));
	return btoa(parts.join(''));
}
function personalFile(pair: Pair) {
	// Only a static template and the new weights enter this file. The recorder,
	// sample, original speech, typed lines and GPU buffers stay behind.
	const head = new TextDecoder().decode(decode(Assets.personal));
	const pieces: BlobPart[] = [head];
	const chunk = 3 * 1024 * 1024;
	let done = 0;
	for (const [index, data] of [pair.main, pair.audio].entries()) {
		pieces.push('<script>Caramel.begin(' + index + ',' + data.length + ')</script>\n');
		for (let i = 0; i < data.length; i += chunk) {
			const b = data.subarray(i, i + chunk);
			const part =
				'<script type="application/octet-stream">' +
				base64(b) +
				'</script><script>Caramel.push()</script>\n';
			pieces.push(new Blob([part]));
			done += b.length;
			update(0.3 + (0.68 * done) / (pair.main.length + pair.audio.length), 'Packing one HTML file');
		}
	}
	pieces.push('<script>Caramel.open()</script></body></html>\n');
	return new Blob(pieces, { type: 'text/html;charset=utf-8' });
}
async function save(job: Extract<Job, { kind: 'export' }>) {
	const voice = job.voice < 0 ? custom : undefined;
	if (job.format === 'card') {
		if (!voice) throw Error('Make a voice first.');
		post({ type: 'card', name: voice.name, embeddings: voice.embeddings });
		return;
	}
	if (job.format === 'page' && !voice) throw Error('Create a voice before saving a personal file.');
	update(0.04, 'Preparing the two GGUF files');
	const pair = voice ? await CarG.save(backbone, decoder, voice) : original;
	if (job.format === 'page') {
		const file = personalFile(pair);
		post({ type: 'page', file, name: voice!.name });
	} else {
		const main = new Blob([pair.main as BlobPart]),
			audio = new Blob([pair.audio as BlobPart]);
		post({ type: 'pair', main, audio, personal: !!voice });
	}
}
self.onmessage = async ({ data: job }: { data: Job }) => {
	if (job.kind === 'cancel') {
		controller?.abort();
		return;
	}
	if (busy) return;
	busy = true;
	try {
		switch (job.kind) {
			case 'load':
				await load(job);
				break;
			case 'speak':
				await speak(job);
				break;
			case 'compile':
				await compile(job);
				break;
			case 'export':
				await save(job);
				break;
			case 'forget':
				forget();
				post({ type: 'forgotten' });
				break;
		}
	} catch (e) {
		if (controller?.signal.aborted) post({ type: 'cancelled' });
		else post({ type: 'error', kind: job.kind, message: e instanceof Error ? e.message : String(e) });
	} finally {
		controller = undefined;
		busy = false;
	}
};
