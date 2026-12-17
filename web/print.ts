/** Plain indexed PNG with a public palette. Each group of 12 × 192 pixels
 * carries one row. Keeping 8-bit indices avoids inflating RGB screenshots
 * and makes repeated columns cheap to encode. */
import { WIDTH, HEIGHT, LEFT, TOP, STRIP, DEPTH, colors, stamp, print, type VoicePrint } from './card';
import { label } from './common';

function chunk(type: string, payload: Uint8Array) {
	const b = new Uint8Array(12 + payload.length),
		v = new DataView(b.buffer);
	v.setUint32(0, payload.length);
	b.set(new TextEncoder().encode(type), 4);
	b.set(payload, 8);
	let crc = -1;
	for (let j = 4; j < b.length - 4; j++) {
		crc ^= b[j];
		for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	v.setUint32(b.length - 4, ~crc);
	return b;
}

export async function png(face: Uint8ClampedArray, indices: Uint8Array) {
	if (face.length !== WIDTH * HEIGHT * 4 || indices.length !== STRIP * DEPTH)
		throw Error('Unexpected card size.');
	const format = new Uint8Array(13),
		size = new DataView(format.buffer);
	size.setUint32(0, WIDTH);
	size.setUint32(4, HEIGHT);
	format[8] = 8;
	format[9] = 3;
	const palette = colors.flat();
	const ink = [30, 30, 26],
		paper = [248, 246, 235];
	for (let i = 0; i < 128; i++)
		for (let j = 0; j < 3; j++) palette.push(Math.round(ink[j] + ((paper[j] - ink[j]) * i) / 127));
	const pixels = new Uint8Array((WIDTH + 1) * HEIGHT);
	for (let y = 0; y < HEIGHT; y++) {
		const at = (WIDTH + 1) * y + 1;
		for (let x = 0; x < WIDTH; x++) {
			const p = 4 * (y * WIDTH + x);
			pixels[at + x] = 32 + Math.round((face[p] * 127) / 255);
		}
		if (y >= TOP && y < TOP + DEPTH)
			pixels.set(indices.subarray((y - TOP) * STRIP, (y - TOP + 1) * STRIP), at + LEFT);
	}
	const packed = new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate'));
	const body = new Uint8Array(await new Response(packed).arrayBuffer());
	return new Blob(
		[
			new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
			chunk('IHDR', format),
			chunk('PLTE', new Uint8Array(palette)),
			chunk('IDAT', body),
			chunk('IEND', new Uint8Array()),
		],
		{ type: 'image/png' },
	);
}

export async function createCard(voice: VoicePrint) {
	const { digest, indices } = await print(voice);
	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const ctx = canvas.getContext('2d')!;
	await document.fonts.ready;
	ctx.fillStyle = 'white';
	ctx.fillRect(0, 0, WIDTH, HEIGHT);
	const right = WIDTH - LEFT;
	function text(
		str: string,
		x: number,
		y: number,
		weight: number,
		pt: number,
		align: 'left' | 'right' = 'left',
		space = 0,
		shade = 'black',
		max = STRIP,
	) {
		ctx.fillStyle = shade;
		ctx.textAlign = align;
		ctx.font = weight + ' ' + pt + 'px Geist, sans-serif';
		ctx.letterSpacing = space + 'px';
		ctx.fillText(str, x, y, max);
	}
	ctx.fillStyle = 'black';
	ctx.beginPath();
	ctx.roundRect(LEFT, 39, 47, 47, 13);
	ctx.fill();
	ctx.strokeStyle = 'white';
	ctx.lineCap = 'round';
	ctx.lineWidth = 3.5;
	for (let i = 0; i < 5; i++) {
		const x = LEFT + 8.5 + i * 7.5,
			h = [4, 10, 15, 10, 4][i];
		ctx.beginPath();
		ctx.moveTo(x, 62.5 - h);
		ctx.lineTo(x, 62.5 + h);
		ctx.stroke();
	}
	text('Caramel', 109, 75, 710, 36, 'left', -1.6);
	text('VOICE CARD     /     01', right, 70, 610, 22, 'right', 2);
	ctx.fillStyle = '#bababa';
	ctx.fillRect(LEFT, 112, STRIP, 2);
	text(label(voice.name), LEFT - 3, 204, 650, 90, 'left', -4, 'black', 680);
	text('Q4_0  ·  ' + stamp(digest), right, 200, 530, 23, 'right', 0.8, '#444');
	text('Drop this PNG into Caramel.html', LEFT, 489, 640, 36, 'left', -1);
	text(
		'Anyone with this card can use the voice. Keep it private.',
		LEFT,
		535,
		470,
		25,
		'left',
		-0.28,
		'#444',
	);
	ctx.fillStyle = 'black';
	ctx.beginPath();
	ctx.roundRect(right - 80, 454, 80, 80, 40);
	ctx.fill();
	ctx.lineWidth = 4;
	ctx.strokeStyle = 'white';
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.beginPath();
	ctx.moveTo(right - 40, 474);
	ctx.lineTo(right - 40, 501);
	ctx.moveTo(right - 51, 491);
	ctx.lineTo(right - 40, 502);
	ctx.lineTo(right - 29, 491);
	ctx.moveTo(right - 58, 503);
	ctx.lineTo(right - 58, 512);
	ctx.lineTo(right - 22, 512);
	ctx.lineTo(right - 22, 503);
	ctx.stroke();
	return png(ctx.getImageData(0, 0, WIDTH, HEIGHT).data, indices);
}
