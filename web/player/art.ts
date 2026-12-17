import { robot } from './robot';
import encodeQR from 'qr';
import { type Speaker, SIZE, ART, link, clean } from './codec';

// Original 100×61 pixel portraits. Work on a logical grid so a PNG export,
// the live playhead and a phone all get exactly the same illustration.
const N = 100,
	H = 61;
const ink = '#201d26',
	paper = '#fff9e8',
	plum = '#413054';
export function portrait(profile: Speaker, mouth = 0, blink = false) {
	if (typeof profile !== 'string') return robot(profile, mouth, blink);
	const c = document.createElement('canvas');
	c.width = N;
	c.height = H;
	const g = c.getContext('2d')!;
	const captain = profile === 'captain';
	const box = (x: number, y: number, w: number, h: number, color = ink) => {
		g.fillStyle = color;
		g.fillRect(x, y, w, h);
	};
	// Axis-aligned scanlines, including curves, never produce blended pixels.
	const oval = (x: number, y: number, rx: number, ry: number, color = ink) => {
		for (let k = -ry; k < ry; k++) {
			const r = Math.round(rx * Math.sqrt(1 - ((k + 0.5) / ry) ** 2));
			box(x - r, y + k, r * 2, 1, color);
		}
	};
	const steps = (cx: number, y: number, rows: number[][], color = ink) => {
		for (const [r, h] of rows) {
			box(cx - r, y, r * 2, h, color);
			y += h;
		}
	};
	const both = (x: number, y: number, w: number, h: number, col = ink) => {
		box(x, y, w, h, col);
		box(N - x - w, y, w, h, col);
	};
	const glint = (x: number, y: number, color = paper) => {
		box(x, y - 2, 1, 5, color);
		box(x - 1, y, 3, 1, color);
	};
	const cloud = (x: number, y: number, col: string) => {
		box(x, y, 26, 2, col);
		box(x + 3, y - 2, 19, 2, col);
		box(x + 6, y - 4, 12, 2, col);
		box(x + 8, y - 6, 7, 2, col);
		box(x + 17, y + 3, 12, 1, col);
	};
	if (captain) {
		box(0, 0, N, H, '#ff612b');
		for (let i = 0; i < 4; i++) {
			const col = ['#ff782e', '#ff9239', '#ffab45', '#ffbf5f'][i];
			box(0, 22 + i * 9, N, 9, col);
			for (let x = 0; x < 100; x += 2) box(x + (i % 2), 21 + i * 9, 1, 1, col);
		}
		oval(50, 39, 31, 31, '#ffe49b');
		cloud(-4, 21, '#ffd078');
		cloud(73, 34, '#fff1c2');
		cloud(0, 42, paper);
		cloud(-12, 45, paper);
		cloud(84, 37, paper);
		cloud(82, 51, '#ffc169');
		box(0, 55, 100, 8, '#e94b2a');
		box(0, 58, 100, 5, '#c7372b');
		box(7, 52, 7, 1, '#fff1c2');
		box(79, 42, 11, 1, paper);
		// Airliner with two parallel contrails.
		g.save();
		g.translate(5, -1);
		for (let x = 0; x < 20; x++) {
			const y = 12 + Math.floor(x / 3);
			box(73 - x, y, 2, 1, paper);
			box(71 - x, y + 2, 2, 1, '#ffa255');
		}
		const plane = '#392433';
		box(74, 8, 3, 4, plane);
		box(76, 10, 8, 2, plane);
		box(79, 9, 8, 2, plane);
		box(83, 8, 7, 2, plane);
		box(88, 7, 4, 2, plane);
		box(78, 6, 3, 2, plane);
		box(80, 7, 3, 2, plane);
		box(82, 8, 3, 1, plane);
		box(83, 11, 3, 2, plane);
		box(82, 13, 2, 2, plane);
		g.restore();
		glint(19, 8);
		glint(89, 22, '#ffe49b');
		glint(8, 32, '#fff0b3');
	} else {
		box(0, 0, N, H, '#6650cd');
		for (let i = 0; i < 5; i++) {
			const col = ['#8362e7', '#a881f1', '#ca9afa', '#f8a0e0', '#ffb2c5'][i];
			box(0, 18 + i * 9, N, 9, col);
			for (let x = 0; x < 100; x += 2) box(x + (i % 2), 17 + i * 9, 1, 1, col);
		}
		oval(50, 39, 31, 31, '#ffcbd8');
		oval(83, 13, 7, 7, '#fff0ce');
		oval(80, 11, 6, 6, '#6650cd');
		for (const [x, y] of [
			[14, 11],
			[6, 28],
			[26, 19],
			[71, 8],
			[92, 25],
			[15, 39],
			[78, 32],
			[5, 6],
			[38, 5],
		])
			glint(x, y);
		for (let i = 0; i < 26; i++) box((i * 37 + 3) % 100, (i * 7 + 8) % 35, 1, 1, paper);
		cloud(-7, 34, '#da9ff9');
		cloud(77, 28, '#bf91fc');
		cloud(82, 45, '#ffcbd8');
		for (let x = 0; x < 100;) {
			const w = 4 + ((x * 17) % 7),
				y = 46 + ((x * 13 + 8) % 13);
			box(x, y, w, 62 - y, '#513585');
			box(x + 1, y - 2, 2, 2, '#513585');
			for (let a = 0; a < w - 2; a += 3)
				for (let b = 0; b < 61 - y; b += 3)
					if ((x + a + b) % 5 < 3) box(x + a + 1, y + b + 2, 1, 1, '#ffacbd');
			x += w + 1;
		}
	}
	const face = captain ? '#ffba78' : '#cb7358',
		light = captain ? '#ffe6ac' : '#f59b70';
	const shade = captain ? '#d27246' : '#90404a',
		blush = captain ? '#fa885b' : '#f87676';
	const jacket = captain ? paper : '#ff5949',
		shadow = captain ? '#a7c0c0' : '#bb324e';
	if (!captain) {
		oval(50, 31, 24, 24);
		oval(50, 27, 22, 18, plum);
		oval(35, 15, 10, 9);
		oval(34, 14, 8, 6, plum);
		oval(64, 15, 10, 9);
		oval(63, 14, 8, 6, plum);
		both(29, 12, 4, 2, '#8661a2');
		both(31, 10, 5, 2, '#8661a2');
		oval(50, 32, 24, 22);
		oval(50, 32, 22, 20, '#ed4660');
		oval(50, 32, 20, 19);
		oval(50, 30, 18, 15, plum);
		box(39, 13, 15, 1, '#ffa0bf');
	}
	// Shoulders, neck and shirt.
	steps(50, 48, [
		[9, 1],
		[15, 1],
		[19, 1],
		[23, 1],
		[26, 2],
		[28, 2],
		[29, 2],
		[30, 4],
	]);
	steps(
		50,
		50,
		[
			[12, 1],
			[18, 1],
			[22, 1],
			[25, 2],
			[27, 2],
			[28, 4],
		],
		jacket,
	);
	both(25, 56, 3, 5, shadow);
	both(24, 58, 2, 4, shadow);
	box(42, 41, 16, 13);
	box(44, 42, 12, 10, shade);
	box(47, 50, 8, 3, face);
	if (captain) {
		for (let i = 0; i < 6; i++) {
			both(37 + i, 50 + i, 2, 2);
			both(42 + i, 49 + i, 2, 2);
			both(27 + i * 2, 53 - Math.floor(i / 2), 2, 4);
		}
		for (let i = 0; i < 3; i++) both(29 + i * 2, 54 - Math.floor(i / 2), 1, 2, '#ffe16e');
		steps(50, 53, [
			[4, 2],
			[3, 1],
			[2, 2],
			[3, 4],
		]);
		both(35, 59, 7, 1, '#c79234');
		both(38, 60, 2, 1, '#f7b936');
	} else {
		steps(50, 52, [
			[10, 2],
			[8, 2],
			[6, 5],
		]);
		steps(
			50,
			53,
			[
				[7, 1],
				[6, 2],
				[4, 3],
				[2, 2],
			],
			'#fff0ce',
		);
		both(36, 57, 2, 4, '#ff8c79');
	}
	// Ears and stepped jaw.
	both(28, 29, 6, 10);
	both(29, 31, 3, 6, shade);
	steps(50, 19, [
		[19, 20],
		[18, 3],
		[16, 2],
		[14, 2],
		[11, 2],
		[8, 2],
		[5, 1],
	]);
	steps(
		50,
		19,
		[
			[17, 20],
			[16, 2],
			[14, 2],
			[12, 2],
			[9, 2],
			[6, 2],
		],
		shade,
	);
	steps(
		51,
		19,
		[
			[16, 19],
			[15, 2],
			[13, 3],
			[10, 2],
			[7, 2],
		],
		face,
	);
	box(34, 27, 29, 4, light);
	box(58, 30, 7, 6, light);
	both(36, 37, 5, 2, blush);
	if (captain) {
		// Pilot cap, braid, visor and wings.
		steps(50, 4, [
			[9, 1],
			[15, 1],
			[18, 1],
			[21, 2],
			[23, 2],
			[24, 4],
			[23, 2],
			[21, 2],
			[19, 4],
		]);
		steps(
			50,
			6,
			[
				[9, 1],
				[15, 1],
				[18, 1],
				[20, 1],
				[21, 2],
				[22, 3],
				[20, 2],
				[18, 2],
			],
			paper,
		);
		box(29, 14, 42, 3, '#c2cfcb');
		box(38, 12, 23, 3, paper);
		box(31, 12, 2, 2, '#c2cfcb');
		box(33, 17, 34, 6);
		box(33, 19, 34, 1, '#ffcb42');
		steps(50, 21, [
			[18, 2],
			[15, 2],
			[11, 1],
		]);
		box(36, 22, 19, 1, '#424556');
		both(38, 11, 9, 2);
		both(40, 13, 7, 2);
		both(42, 15, 5, 1);
		both(39, 12, 7, 1, '#f7b936');
		both(41, 14, 5, 1, '#f7b936');
		oval(50, 13, 5, 5);
		oval(50, 13, 3, 3, '#ffb32a');
		glint(49, 12);
		both(31, 20, 4, 10);
		both(33, 28, 2, 4);
		// Aviation glasses.
		box(34, 29, 32, 2);
		for (const x of [41, 59]) {
			steps(x, 28, [
				[5, 1],
				[7, 6],
				[6, 2],
				[4, 1],
			]);
			box(x - 5, 30, 9, 4, '#3a364c');
			box(x - 4, 34, 7, 1, plum);
			if (!blink) for (let j = 0; j < 4; j++) box(x - j - 1, 30 + j, 2, 1, '#9adad8');
			box(x + 2, 30, 1, 1, paper);
		}
		box(48, 35, 2, 3, shade);
		box(49, 37, 4, 1, shade);
		// Headset and mic.
		both(26, 28, 7, 11);
		both(28, 30, 3, 7, '#4e4c59');
		both(28, 30, 3, 2, '#929aaa');
		box(71, 38, 2, 5);
		box(67, 42, 5, 2);
		box(59, 43, 9, 2);
		box(58, 42, 5, 4);
		box(59, 43, 3, 1, '#62616b');
		both(44, 39, 6, 2);
		both(42, 40, 5, 2);
		both(41, 41, 3, 2);
	} else {
		steps(50, 13, [
			[6, 2],
			[11, 2],
			[14, 2],
			[17, 2],
		]);
		for (let j = 0; j < 10; j++) {
			box(32, 19 + j, Math.max(1, 18 - j * 2), 1);
			box(51 + j, 19 + j, Math.max(1, 17 - j), 1);
		}
		box(37, 25, 6, 1);
		box(56, 25, 6, 1);
		both(26, 27, 9, 14);
		both(27, 29, 6, 10, '#ff534e');
		both(27, 29, 3, 7, '#ff987c');
		both(30, 32, 2, 5, '#ffd34a');
		both(31, 42, 2, 4, '#ffdc69');
		for (const x of [41, 59]) {
			box(x - 4, 30, 8, 2);
			if (!blink) {
				box(x - 3, 31, 6, 5);
				box(x - 1, 31, 2, 2, paper);
				box(x - 2, 35, 4, 1, '#462852');
			}
		}
		box(36, 29, 2, 2);
		box(62, 29, 2, 2);
		box(48, 35, 2, 3, shade);
		box(49, 37, 4, 1, shade);
		glint(32, 44, '#fff5a6');
	}
	if (mouth === 0) {
		box(46, 43, 8, 1);
		both(45, 42, 2, 1);
		box(48, 44, 4, 1, shade);
	} else {
		const w = mouth === 1 ? 3 : 5;
		box(50 - w, 41, 2 * w, 2 + mouth);
		box(51 - w, 42 + mouth, 2 * w - 2, 1, '#f46d64');
		if (mouth > 1) box(51 - w, 41, 2 * w - 2, 1, paper);
	}
	return c;
}

type Ctx = CanvasRenderingContext2D;
const family = 'Geist, system-ui, sans-serif';
export function renderArt(g: Ctx, art: CanvasImageSource) {
	g.save();
	g.imageSmoothingEnabled = false;
	g.drawImage(art, 0, 0, SIZE, ART);
	g.restore();
}

export type WordTime = { word: string; start: number; end: number };
export type Highlight = (timing: WordTime[] | undefined, seconds: number) => void;
function drawLine(g: Ctx, text: string, width = 788): Highlight {
	let rows: string[] = [],
		size = 78;
	for (; size > 15; size -= 2) {
		g.font = '650 ' + size + 'px ' + family;
		g.letterSpacing = -size * 0.042 + 'px';
		rows = [''];
		for (const word of clean(text).split(' ')) {
			const last = rows.length - 1,
				append = rows[last] ? rows[last] + ' ' + word : word;
			if (g.measureText(append).width <= width) rows[last] = append;
			else {
				if (rows[last]) rows.push('');
				for (const c of word) {
					if (g.measureText(rows.at(-1) + c).width > width) rows.push('');
					rows[rows.length - 1] += c;
				}
			}
		}
		if (rows.length * size * 1.06 <= 288) break;
	}
	const h = size * 1.06,
		top = ART + 177 - ((rows.length - 1) * h) / 2 + size * 0.32;
	const draw = () => rows.forEach((row, i) => g.fillText(row, 48, top + i * h, width));
	draw();
	// Index the words by character position, so the exact timestamps from
	// decoder.js also work for digits, repeated words and wrapped lines.
	const source = clean(text).replace(/[‘’]/g, "'");
	const spans = Array.from(source.matchAll(/[A-Za-z]+(?:'[A-Za-z]+)*|[0-9]+(?:\.[0-9]+)?/g), (m) => ({
		word: m[0],
		start: m.index,
		end: m.index + m[0].length,
	}));
	const font = g.font,
		spacing = g.letterSpacing;
	let offset = 0,
		prior = -1;
	const bounds = rows.map((row, i) => {
		if (source[offset] === ' ') offset++;
		const start = offset;
		offset += row.length;
		return { row, start, end: offset, y: top + i * h };
	});
	return (timing, seconds) => {
		const active = timing?.findIndex((w) => seconds >= w.start && seconds < w.end) ?? -1;
		const span = spans[active];
		const index = span && span.word === timing?.[active]?.word ? active : -1;
		if (prior === index) return;
		prior = index;
		g.save();
		g.font = font;
		g.letterSpacing = spacing;
		g.fillStyle = paper;
		g.fillRect(0, ART, width + 52, 342);
		g.fillStyle = ink;
		draw();
		if (index >= 0) {
			g.beginPath();
			for (const { row, start, end, y } of bounds) {
				if (span.start >= end || span.end <= start) continue;
				const x = (pos: number) => 48 + g.measureText(row.slice(0, Math.max(pos - start, 0))).width;
				const left = x(span.start);
				g.rect(left - 1, y - size, x(span.end) - left + 2, size * 1.3);
			}
			g.clip();
			g.fillStyle = '#d94715';
			draw();
		}
		g.restore();
	};
}

// Percent encoding triples non-ASCII byte counts in URLSearchParams.
// A QR has a UTF-8 byte mode. Preserve the escapes on ASCII delimiters so
// a question, a plus sign and an ampersand still round-trip as text.
function matrixFor(profile: Speaker, text: string, tone?: string) {
	const url = link({ profile, text, tone }).replace(/(?:%[89A-F][0-9A-F])+/g, (s) =>
		decodeURIComponent(s),
	);
	return encodeQR(url, 'raw', { ecc: 'medium', border: 4 });
}
export function printCaption(
	g: Ctx,
	profile: Speaker,
	text: string,
	tone?: string,
	privateTake = false,
) {
	g.save();
	g.fillStyle = paper;
	g.fillRect(0, ART, SIZE, SIZE - ART);
	g.fillStyle = ink;
	const highlight = drawLine(g, text, privateTake ? 1104 : 788);
	g.letterSpacing = '0px';
	g.fillRect(48, ART + 345, SIZE - 96, 3);
	const x = 48,
		y = ART + 407;
	for (const [i, h] of [15, 31, 48, 28, 18].entries())
		g.fillRect(x + i * 12, Math.round(y - h / 2), 7, h);
	g.font = '765 36px ' + family;
	g.letterSpacing = '-1.6px';
	g.fillText('Voice.png', 125, y + 11);
	g.letterSpacing = '3px';
	g.font = '650 25px ' + family;
	g.fillText(
		privateTake
			? 'CARAMEL-2'
			: tone
				? 'NATURAL  /  ' + tone.toUpperCase()
				: typeof profile !== 'string'
					? 'BOT ' + profile.serial.slice(0, 4) + '  /  88 B'
					: profile === 'captain'
						? 'CAPTAIN'
						: 'ADA',
		350,
		y + 10,
	);
	if (privateTake) {
		g.fillText('VOICE TAKE', 930, y + 10);
		g.restore();
		return highlight;
	}
	g.fillText('SCAN TO PLAY', 875, y + 10);
	g.letterSpacing = '0px';
	g.beginPath();
	g.moveTo(1133, y + 14);
	g.lineTo(1133, y - 15);
	g.moveTo(1120, y - 4);
	g.lineTo(1133, y - 17);
	g.lineTo(1146, y - 4);
	g.strokeStyle = ink;
	g.lineWidth = 4;
	g.stroke();
	if (/[a-z0-9]/i.test(text)) {
		const matrix = matrixFor(profile, text, tone);
		// Pixel-aligned edges, 4-module quiet zone, never smoothed or stretched.
		const step = Math.floor(345 / matrix.length);
		const x = Math.floor(1008 - (step * matrix.length) / 2),
			y = Math.floor(ART + 174 - (step * matrix.length) / 2);
		g.fillStyle = '#16151a';
		for (const [j, row] of matrix.entries())
			for (const [i, on] of row.entries()) if (on) g.fillRect(x + i * step, y + j * step, step, step);
	}
	g.restore();
	return highlight;
}

export function cardFace(profile: Speaker, text: string, art?: CanvasImageSource, tone?: string) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = SIZE;
	const g = canvas.getContext('2d')!;
	renderArt(g, art ?? portrait(profile));
	printCaption(g, profile, text, tone);
	return canvas;
}
export async function raster(canvas: HTMLCanvasElement) {
	const png = await new Promise<Blob>((ok, fail) =>
		canvas.toBlob((b) => (b ? ok(b) : fail(Error('Could not save the picture.'))), 'image/png'),
	);
	return new Uint8Array(await png.arrayBuffer());
}
export function showQR(canvas: HTMLCanvasElement, profile: Speaker, text: string, tone?: string) {
	const matrix = matrixFor(profile, text, tone);
	const step = Math.max(3, Math.floor(1024 / matrix.length));
	canvas.width = canvas.height = matrix.length * step;
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = '#fffdf7';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.fillStyle = '#171519';
	for (const [j, row] of matrix.entries())
		for (const [i, on] of row.entries()) if (on) ctx.fillRect(i * step, j * step, step, step);
}
