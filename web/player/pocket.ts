/** Derive the same compact identity from a microphone clip, an existing
 * Caramel prompt, or the data in a printed code. Only static models and
 * executable code from our own build are used. A recording stays in RAM. */
import { micProfile, cardProfile } from '../profile/profile';
import world from '../profile/world.wasm';
import { VoiceTransfer } from '../pocket/transfer.js';
import { sha256 } from './codec';

declare const TRANSFER_SHA: string;
declare const ROWS_SHA: string;
let model: Uint8Array<ArrayBuffer> | undefined, map: Uint8Array<ArrayBuffer> | undefined;
async function verified(file: string, hash: string) {
	const response = await fetch(file);
	if (!response.ok) throw Error('The small voice engine is unavailable. Reconnect and try again.');
	const b = new Uint8Array(await response.arrayBuffer());
	if ((await sha256(b)) !== hash)
		throw Error('The local voice model is out of date. Reload the player.');
	return b;
}
interface Input {
	pcm?: Float32Array;
	rows?: Uint8Array;
	code?: Uint8Array;
}
self.onmessage = async ({ data }: MessageEvent<Input>) => {
	function report(label: string, portion: number) {
		self.postMessage({ type: 'progress', label, portion, loaded: 0, total: 0 });
	}
	try {
		let code = data.code;
		if (data.pcm) {
			report('Measuring pitch and tone on your device', 0.16);
			const profile = await micProfile(data.pcm, world.buffer);
			code = VoiceTransfer.encode(profile);
		} else if (data.rows) {
			report('Reading voice features from the PNG', 0.16);
			map ??= await verified('rows.bin', ROWS_SHA);
			code = VoiceTransfer.encode(cardProfile(data.rows, map.buffer));
		}
		if (!(code instanceof Uint8Array) || code.length !== 88 || VoiceTransfer.version !== 1)
			throw Error('Unsupported QR voice format.');
		const profile = VoiceTransfer.decode(code);
		report('Preparing the 88-byte profile', 0.5);
		model ??= await verified('transfer.bin', TRANSFER_SHA);
		const weights = VoiceTransfer.compile(model, profile) as Uint8Array;
		self.postMessage({ type: 'profile', code, weights }, { transfer: [code.buffer, weights.buffer] });
	} catch (e) {
		self.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
	} finally {
		data.pcm?.fill(0);
		data.rows?.fill(0);
	}
};
