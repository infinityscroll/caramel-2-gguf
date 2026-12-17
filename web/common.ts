export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const button = (id: string) => $<HTMLButtonElement>(id);
export const input = (id: string) => $<HTMLInputElement>(id);
export const dialog = (id: string) => $<HTMLDialogElement>(id);
export function icon(id: string, use: string) {
	$(id)
		.querySelector('use')
		?.setAttribute('href', '#' + use);
}
export function wav(pcm: Float32Array, rate = 48000) {
	const b = new ArrayBuffer(44 + 2 * pcm.length),
		d = new DataView(b);
	const set = (p: number, v: number) => d.setUint32(p, v, true);
	const short = (p: number, v: number) => d.setUint16(p, v, true);
	const text = (p: number, s: string) => [...s].forEach((c, k) => d.setUint8(p + k, c.charCodeAt(0)));
	text(0, 'RIFF');
	set(4, b.byteLength - 8);
	text(8, 'WAVEfmt ');
	set(16, 16);
	short(20, 1);
	short(22, 1);
	set(24, rate);
	set(28, rate * 2);
	short(32, 2);
	short(34, 16);
	text(36, 'data');
	set(40, b.byteLength - 44);
	for (let i = 0; i < pcm.length; i++)
		d.setInt16(44 + 2 * i, Math.round(Math.min(1, Math.max(-1, pcm[i])) * 32767), true);
	return new Blob([b], { type: 'audio/wav' });
}
export const label = (name: string) => name[0].toUpperCase() + name.slice(1);
export function describe(e: unknown) {
	return e instanceof Error ? e.message : String(e);
}
export function from64(s: string) {
	const fn = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
	return fn ? fn(s) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
