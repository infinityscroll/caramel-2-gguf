/** Voice.png v1. A normal PNG with one private, ancillary, unsafe-to-copy
 * caRM chunk. It carries data only. The runtime is always site-owned code.
 * PNG decoders can ignore caRM. The QR provides an independent recovery path. */
import voices from './voices.json';
import { voices as naturalVoices, type Assets, verify } from '../natural/assets';
import type { VoicePrint } from '../card';

export const SIZE = 1200,
	ART = 732,
	LIMIT = 180;
export const HOME = 'https://infinityscroll.github.io/caramel-2-gguf/';
export const profiles = ['captain', 'ada'] as const;
export type Profile = (typeof profiles)[number];
export interface VoiceCode {
	readonly token: string;
	readonly bytes: Uint8Array;
	readonly serial: string;
}
export type Speaker = Profile | VoiceCode;
export type Message = { profile: Speaker; text: string; tone?: string };
export type VoiceModel = { tone: string; assets: Assets };
// Generated from voices/captain.wav with the same mic path as the recorder.
export const pocketDemo =
	'XbOGqVdXfJtZhHpKt0urmIajbZV-jmNok1tZR1NdVot_ZYaiomqQp4Oic32KTYFhmIFkS51zS3Jtk4J8bKWAW3BqbkujO19XoVF6mIifjpizfYJtpVaIqBuUb2g';
export type Card = {
	profile: Profile;
	text: string;
	weights: Uint8Array;
	voice: VoicePrint;
	cover: boolean;
	natural?: VoiceModel;
};
export const demo = (profile: Profile) => 'cards/' + (profile === 'captain' ? 'Captain' : 'Ada');
const te = new TextEncoder(),
	td = new TextDecoder('utf-8', { fatal: true });
const TYPE = 0x6361524d,
	END = 0x49454e44,
	DATA = 0x49444154;
const identity = 'This voice card is damaged or comes from an unsupported model. Try the original PNG.';
function check(ok: unknown, message = identity): asserts ok {
	if (!ok) throw Error(message);
}
export const clean = (value: string) =>
	value
		.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
		.trim()
		.replace(/\s+/gu, ' ');
const nameOf = (profile: Profile) => (profile === 'ada' ? 'ada_live' : 'captain');
export async function sha256(bytes: Uint8Array) {
	const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
	return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}
export async function identify(rows: Uint8Array) {
	const id = await sha256(rows);
	return profiles.find((s) => voices[s].print === id);
}
export function checkedText(text: string) {
	const value = clean(text);
	check(value.length >= 1 && value.length <= LIMIT, 'Write a short line first.');
	check(/[a-z0-9]/i.test(value), 'Use English words or numbers so the voice has something to say.');
	return value;
}
export function link({ profile, text, tone }: Message) {
	if (typeof profile !== 'string') {
		check(tone === undefined);
		const q = new URLSearchParams([
			['v1', profile.token],
			['say', checkedText(text)],
		]);
		return HOME + '#' + q.toString();
	}
	const value = new URLSearchParams([[profile, checkedText(text)]]);
	if (tone !== undefined) {
		check(naturalVoices.includes(tone));
		value.append('voice', tone);
	}
	return HOME + '#' + value.toString();
}
// Parse only our own voice/text scheme. Never navigate to a decoded URL.
export function parseLink(raw: string): Message | undefined {
	if (!raw.startsWith(HOME + '#') || raw.length > 2200) return;
	const q = new URLSearchParams(raw.slice(HOME.length + 1));
	if (q.size === 2 && q.has('v1') && q.has('say')) {
		try {
			return { profile: decodeVoice(q.get('v1')!), text: checkedText(q.get('say')!) };
		} catch {
			return;
		}
	}
	const profile = profiles.find((p) => q.has(p));
	const tone = q.get('voice');
	if (!profile || q.size !== (tone === null ? 1 : 2) || (tone !== null && !naturalVoices.includes(tone)))
		return;
	try {
		return { profile, text: checkedText(q.get(profile)!), ...(tone ? { tone } : {}) };
	} catch {
		return;
	}
}

const crc = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
	return n;
});
function sum(data: Uint8Array) {
	let n = -1;
	for (let i = 0; i < data.length; i++) n = crc[(n ^ data[i]) & 255] ^ (n >>> 8);
	return ~n >>> 0;
}
export function isPNG(v: DataView) {
	return (
		v.byteLength >= 33 &&
		v.getUint32(0) === 0x89504e47 &&
		v.getUint32(4) === 0x0d0a1a0a &&
		v.getUint32(8) === 13 &&
		v.getUint32(12) === 0x49484452
	);
}

// A second, independent format for the *printed* QR. v1 = 88 acoustic
// values plus a big-endian CRC-32, in 123 unpadded base64url characters.
// The host, version and words are separate. There is no recording or
// speaker identifier to look up on a server.
export function voiceCode(data: Uint8Array): VoiceCode {
	check(data.length === 88, 'Expected an 88-byte voice profile.');
	const packet = new Uint8Array(92);
	packet.set(data);
	const checksum = sum(data);
	new DataView(packet.buffer).setUint32(88, checksum);
	const token = btoa(String.fromCharCode(...packet))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replace(/=+$/, '');
	return {
		token,
		bytes: packet.slice(0, 88),
		serial: checksum.toString(16).padStart(8, '0').toUpperCase(),
	};
}
export function decodeVoice(token: string): VoiceCode {
	check(/^[A-Za-z0-9_-]{123}$/.test(token), 'Invalid voice code.');
	const bytes = Uint8Array.from(atob(token.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
		c.charCodeAt(0),
	);
	const result = voiceCode(bytes.subarray(0, 88));
	check(token === result.token, 'This voice QR is incomplete. Ask for the original.');
	return result;
}
function view(bytes: Uint8Array) {
	return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
// Optional kiTT v1 chunk after caRM. Fixed order, unsigned big-endian
// lengths and bounded gzip members. Only the three pinned data files are
// accepted. WASM, JavaScript and URL strings never come from an image.
const KIT = 0x6b695454;
function kitNames(tone: string) {
	check(naturalVoices.includes(tone));
	return ['english.bin', 'dictionary.bin', tone + '.bin'];
}
async function readKit(chunk: Uint8Array) {
	const v = view(chunk);
	check(chunk.length >= 16 && chunk[0] === 1 && chunk[1] < naturalVoices.length && v.getUint16(2) === 0);
	const tone = naturalVoices[chunk[1]],
		assets: Assets = {};
	let at = 16;
	const { signal } = new AbortController();
	for (const [i, name] of kitNames(tone).entries()) {
		const n = v.getUint32(4 + i * 4);
		check(n > 0 && n <= chunk.length - at);
		const packed = Uint8Array.from(chunk.subarray(at, at + n));
		await verify(name, packed, signal);
		assets[name] = packed.buffer;
		at += n;
	}
	check(at === chunk.length);
	return { tone, assets };
}
async function writeKit({ tone, assets }: VoiceModel) {
	const parts = kitNames(tone).map((n) => new Uint8Array(assets[n]));
	const size = 16 + parts.reduce((n, b) => n + b.length, 0);
	check(size <= 12_000_000);
	const out = new Uint8Array(size + 12),
		v = view(out);
	v.setUint32(0, size);
	v.setUint32(4, KIT);
	out[8] = 1;
	out[9] = naturalVoices.indexOf(tone);
	let at = 24;
	for (const [i, b] of parts.entries()) {
		v.setUint32(12 + i * 4, b.length);
		out.set(b, at);
		at += b.length;
	}
	await readKit(out.subarray(8, at));
	v.setUint32(at, sum(out.subarray(4, at)));
	return out;
}
function inspect(bytes: Uint8Array) {
	const v = view(bytes);
	check(isPNG(v) && v.getUint32(16) === SIZE && v.getUint32(20) === SIZE);
	let start = 8,
		count = 0,
		data = false,
		chunk: Uint8Array | undefined,
		kit: Uint8Array | undefined;
	while (start + 12 <= bytes.length && ++count <= 8192) {
		const n = v.getUint32(start),
			type = v.getUint32(start + 4),
			tail = start + 8 + n;
		check(tail + 4 <= bytes.length);
		if (type === TYPE) {
			check(
				!chunk && n >= 8 && n <= 2_500_000 && sum(bytes.subarray(start + 4, tail)) === v.getUint32(tail),
			);
			chunk = bytes.subarray(start + 8, tail);
		}
		if (type === KIT) {
			check(
				!kit && n >= 16 && n <= 12_000_000 && sum(bytes.subarray(start + 4, tail)) === v.getUint32(tail),
			);
			kit = bytes.subarray(start + 8, tail);
		}
		if (type === DATA) data = true;
		if (type === END) {
			check(data && n === 0 && tail + 4 === bytes.length);
			return { start, chunk, kit };
		}
		start = tail + 4;
	}
	throw Error(identity);
}
export async function pack(picture: Uint8Array, card: Card, notice?: string) {
	const { start, chunk, kit } = inspect(picture);
	check(!chunk && !kit);
	const extras = card.natural ? await writeKit(card.natural) : new Uint8Array(0);
	const credits = notice ? makeNotice(notice) : new Uint8Array(0);
	const { profile, weights, voice, cover } = card,
		preset = voices[profile];
	const message = te.encode(checkedText(card.text));
	check((await sha256(weights)) === preset.sha256 && (await identify(voice.embeddings)) === profile);
	const n = 8 + message.length + weights.length + voice.embeddings.length;
	const out = new Uint8Array(picture.length + n + 12 + extras.length + credits.length);
	out.set(picture.subarray(0, start));
	const body = out.subarray(start),
		v = view(body);
	v.setUint32(0, n);
	v.setUint32(4, TYPE);
	body[8] = 1;
	body[9] = profiles.indexOf(profile);
	body[10] = Number(cover);
	body[11] = voice.embeddings.length / 1152;
	v.setUint16(12, message.length);
	v.setUint16(14, 0);
	body.set(message, 16);
	body.set(voice.embeddings, 16 + message.length);
	body.set(weights, 16 + message.length + voice.embeddings.length);
	v.setUint32(8 + n, sum(body.subarray(4, 8 + n)));
	body.set(extras, n + 12);
	body.set(credits, n + 12 + extras.length);
	body.set(picture.subarray(start), n + 12 + extras.length + credits.length);
	return out;
}
function makeNotice(text: string) {
	const b = te.encode('Copyright\0\0\0\0\0' + text);
	const out = new Uint8Array(12 + b.length),
		v = view(out);
	v.setUint32(0, b.length);
	v.setUint32(4, 0x69545874);
	out.set(b, 8);
	v.setUint32(out.length - 4, sum(out.subarray(4, out.length - 4)));
	return out;
}
export async function unpack(bytes: Uint8Array): Promise<Card | undefined> {
	const { chunk, kit } = inspect(bytes);
	if (!chunk) return;
	check(chunk[0] === 1 && chunk[1] < profiles.length && chunk[2] <= 1 && view(chunk).getUint16(6) === 0);
	const profile = profiles[chunk[1]],
		preset = voices[profile];
	const rows = chunk[3],
		begin = 8 + view(chunk).getUint16(4),
		end = begin + rows * 1152;
	check(rows >= 15 && rows <= 77 && begin <= 8 + LIMIT * 4 && chunk.length === end + preset.size);
	const embeddings = new Uint8Array(chunk.subarray(begin, end)),
		weights = new Uint8Array(chunk.subarray(end));
	check((await sha256(weights)) === preset.sha256 && (await identify(embeddings)) === profile);
	const text = checkedText(td.decode(chunk.subarray(8, begin)));
	return {
		profile,
		text,
		cover: !!chunk[2],
		weights,
		voice: { name: nameOf(profile), embeddings },
		...(kit ? { natural: await readKit(kit) } : {}),
	};
}
