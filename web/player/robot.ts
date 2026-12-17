import type { VoiceCode } from './codec';

const palettes = [
	['#6adbc2', '#139991', '#074b60', '#c6f8d7', '#fffbb8', '#92ffe3', '#ff713c'],
	['#829df7', '#475cb8', '#2e2463', '#a7e6ff', '#fffbc1', '#f7d657', '#ff7050'],
	['#ff8e9e', '#de526b', '#8b305e', '#ffd4b0', '#fff4c5', '#8afdee', '#ef5670'],
	['#ffbb59', '#fb7933', '#b23f40', '#ffe398', '#fffbb8', '#93faff', '#fa6641'],
	['#d79df4', '#9d60dc', '#4a398a', '#ffc4f2', '#fff3be', '#a5ff7a', '#e74898'],
	['#a0da68', '#44a46c', '#185852', '#d0fc89', '#fffcd0', '#d3ff7f', '#ff7c47'],
];
// The picture is a deterministic fingerprint of the 88 bytes. It neither
// predicts someone's appearance nor requires a photo. Eyes and mouth vary
// independently of pitch and the remaining acoustic measurements.
export function robot(code: VoiceCode, open: number, blink = false) {
	const c = document.createElement('canvas');
	c.width = 100;
	c.height = 61;
	const g = c.getContext('2d')!;
	const seed = Number.parseInt(code.serial, 16) >>> 0;
	const [sky, horizon, shadow, glow, paper, led, accent] = palettes[seed % palettes.length];
	const dark = '#191d2c',
		visor = '#1f2938',
		metal = '#84a2ab',
		white = '#fffae9',
		mist = '#ccddd9';
	function box(x: number, y: number, w: number, h: number, col = dark) {
		g.fillStyle = col;
		g.fillRect(x, y, w, h);
	}
	function both(x: number, y: number, w: number, h: number, col = dark) {
		box(x, y, w, h, col);
		box(100 - x - w, y, w, h, col);
	}
	function round(x: number, y: number, w: number, h: number, k: number, col = dark) {
		box(x + k, y, w - 2 * k, h, col);
		for (let i = 1; i <= k; i++) {
			const a = k - i;
			box(x + a, y + i, 1, h - 2 * i, col);
			box(x + w - 1 - a, y + i, 1, h - 2 * i, col);
		}
	}
	function disk(x: number, y: number, r: number, col = dark) {
		for (let k = 0; k < r; k++) {
			const w = Math.round(Math.sqrt(r * r - (k + 0.5) ** 2));
			box(x - w, y + k, 2 * w, 1, col);
			box(x - w, y - 1 - k, 2 * w, 1, col);
		}
	}
	function star(x: number, y: number, col = white) {
		box(x, y - 2, 1, 5, col);
		box(x - 1, y, 3, 1, col);
	}
	box(0, 0, 100, 61, sky);
	box(0, 34, 100, 27, horizon);
	disk(50, 39, 30, glow);
	for (let i = 0; i < 7; i++) {
		const y = 36 + i * 3,
			k = 3 + ((seed >> (i + 6)) & 15);
		both(k - 3, y, 14, 1, i % 2 === 1 ? sky : glow);
	}
	for (let x = 0; x < 100; x++) {
		const v = (((seed >>> (x % 24)) & 3) + x) % 5;
		if (x % 3 === 0) box(x, 58 - v, 2, 8, shadow);
	}
	star(10, 24);
	star(23, 7);
	star(88, 14);
	star(79, 25);
	star(17, 45, glow);
	star(94, 39, glow);
	for (let i = 0; i < 2; i++) {
		const x = i === 1 ? 16 : 81,
			y = i === 1 ? 14 : 41;
		box(x, y, 4, 2, paper);
		box(x + 2, y - 6, 2, 6, paper);
		box(x + 4, y - 6, 2, 2, paper);
	}
	// Feet, torso and a tiny VU meter.
	round(29, 51, 42, 30, 6);
	round(31, 53, 38, 30, 5, white);
	both(31, 59, 5, 4, metal);
	both(34, 55, 2, 4, mist);
	round(38, 45, 24, 10, 2);
	box(41, 48, 18, 5, metal);
	box(42, 49, 16, 2, shadow);
	box(40, 56, 20, 6);
	for (let j = 0; j < 6; j++) box(42 + j * 3, 58, 2, 2, j < 3 + open ? (j > 3 ? accent : led) : shadow);
	// Antenna and signal.
	const ax = [50, 39, 61][(seed >>> 3) % 3];
	box(ax - 2, 6, 4, 9);
	box(ax - 1, 6, 2, 8, metal);
	disk(ax, 6, 5);
	disk(ax, 6, 3, accent);
	box(ax - 2, 4, 2, 2, white);
	if ((seed >>> 12) & 1) {
		for (const d of [-1, 1]) {
			box(ax + 8 * d, 4, 2, 4, shadow);
			box(ax + 11 * d, 3, 1, 6, shadow);
		}
	}
	const y = 13;
	both(22, 22, 7, 18);
	both(21, 25, 4, 12);
	both(23, 25, 4, 11, accent);
	both(23, 24, 4, 3, white);
	both(24, 34, 2, 4, shadow);
	round(26, y - 1, 48, 39, 6);
	round(28, y + 1, 44, 35, 5, metal);
	round(28, y + 1, 44, 32, 5, white);
	round(28, y + 4, 44, 30, 4, mist);
	box(33, y + 2, 22, 1, paper);
	both(30, 18, 2, 4, white);
	for (let j = 0; j < 3; j++) box(59 + j * 2, 15, 1, 2, shadow);
	round(30, y + 6, 40, 25, 5);
	round(32, y + 8, 36, 21, 4, visor);
	box(35, 21, 22, 1, '#465766');
	box(33, 22, 7, 1, '#465766');
	const eyes = (seed >>> 5) % 4;
	if (blink) both(37, 29, 7, 2, led);
	else if (eyes === 0) {
		both(39, 25, 4, 8, led);
		both(38, 26, 6, 6, led);
	} else if (eyes === 1) {
		both(37, 27, 8, 4, led);
		both(39, 25, 4, 8, led);
	} else if (eyes === 2) {
		both(38, 26, 6, 2, led);
		both(37, 28, 2, 4, led);
		both(43, 28, 2, 4, led);
	} else {
		for (const x of [41, 59]) {
			disk(x, 29, 4, led);
			box(x - 1, 27, 2, 4, visor);
		}
	}
	both(35, 34, 4, 2, accent);
	if (open === 0) {
		box(46, 37, 8, 1, led);
		both(44, 35, 2, 2, led);
	} else if (open === 1) round(47, 35, 6, 4, 1, led);
	else {
		const wave = open === 2 ? [2, 4, 2, 4, 2] : [2, 5, 8, 5, 2];
		for (const [i, h] of wave.entries()) box(43 + i * 3, 36 - Math.floor(h / 2), 2, h, led);
	}
	both(32, 45, 2, 2, metal);
	box(46, 45, 8, 1, metal);
	return c;
}
