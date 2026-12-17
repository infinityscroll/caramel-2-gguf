import decodeQR from 'qr/decode.js';
import { portrait } from './art';
import { readCard, WIDTH, HEIGHT, type VoicePrint } from '../card';
import {
	SIZE,
	ART,
	identify,
	unpack,
	isPNG,
	parseLink,
	type Card,
	type Profile,
	type Message,
} from './codec';

interface Scan {
	card?: Card;
	voice?: VoicePrint;
	message?: Message;
	profile?: Profile;
	art?: HTMLCanvasElement;
}
function crop(source: ImageBitmap, recover = false) {
	const canvas = document.createElement('canvas');
	canvas.width = SIZE;
	canvas.height = ART;
	const g = canvas.getContext('2d')!;
	g.fillStyle = '#fff9e8';
	g.fillRect(0, 0, SIZE, ART);
	const scale = Math.max(SIZE / source.width, ART / source.height);
	const w = scale * source.width,
		h = scale * source.height;
	g.imageSmoothingQuality = 'high';
	g.drawImage(source, (SIZE - w) / 2, recover ? 0 : (ART - h) / 2, w, h);
	return canvas;
}
// The lower-right locator survives many editors and messaging apps. Scan
// the isolated square first so dark pixels in the portrait can't interfere.
function recover(source: ImageBitmap) {
	const canvas = document.createElement('canvas');
	const g = canvas.getContext('2d', { willReadFrequently: true })!;
	const w = source.width,
		h = source.height,
		k = Math.min(1, 1500 / Math.max(w, h));
	const boxes: number[][] = [];
	const square = Math.abs(w - h) <= 1;
	if (square) boxes.push([0.698 * w, 0.609 * h, 0.302 * w, 0.302 * h, 425, 425]);
	boxes.push([0, 0, w, h, Math.round(k * w), Math.round(k * h)]);
	if (!square) {
		// A chat screenshot often centers the card between two captions.
		// Keep the locator square and try above and below the center line
		// when the heading and footer have different heights.
		const side = Math.min(w, h);
		const span = 0.38 * side;
		// For a small thumbnail, retry at an integer multiple of the
		// source resolution to avoid blurring two-pixel modules together.
		const scales = span < 256 ? [425, Math.round(span) * 2] : [425];
		for (const pixels of scales)
			for (const offset of [0, 0.09, -0.09])
				boxes.push([w / 2 + 0.12 * side, h / 2 + (0.05 + offset) * side, span, span, pixels, pixels]);
	}
	for (const [x, y, a, b, c, d] of boxes) {
		if (Math.min(a, b, c, d) < 75) continue;
		canvas.width = c;
		canvas.height = d;
		g.fillStyle = 'white';
		g.fillRect(0, 0, c, d);
		g.drawImage(source, x, y, a, b, 0, 0, c, d);
		try {
			const value = decodeQR(g.getImageData(0, 0, c, d));
			const result = parseLink(value);
			if (result) return { message: result, card: square && x > 0 };
		} catch {
			/* Most ordinary photos have no code. */
		}
	}
}
// Distinguish a user photo from the generated artwork after a messaging app
// strips chunks and recompresses the file. A small downsample of the top
// illustration survives JPEG better than exact pixel or file hashes.
function recoveredPhoto(source: ImageBitmap, message: Message) {
	if (Math.abs(source.width - source.height) > 1) return;
	const known = portrait(message.profile);
	const canvas = document.createElement('canvas');
	canvas.width = 100;
	canvas.height = 61;
	const ctx = canvas.getContext('2d')!;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, source.width, (source.height * ART) / SIZE, 0, 0, 100, 61);
	const preview = ctx.getImageData(0, 0, 100, 61).data;
	const match = known.getContext('2d')!.getImageData(0, 0, 100, 61).data;
	let error = 0;
	for (let i = 0; i < match.length; i++) error += Math.abs(match[i] - preview[i]);
	if (error > match.length * 22) return crop(source, true);
}
// WebKit can report loadeddata one frame before the first pixels are
// available. Clips re-sent through other apps may start with a fade, too.
async function seekFrame(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
	return new Promise<boolean>((resolve) => {
		const done = () => finish(true);
		const fail = () => finish(false);
		const finish = (ok: boolean) => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', fail);
			video.onseeked = video.onerror = null;
			resolve(ok);
		};
		const timer = setTimeout(fail, 2500);
		signal?.addEventListener('abort', fail, { once: true });
		video.onseeked = done;
		video.onerror = fail;
		try {
			video.currentTime = time;
		} catch {
			fail();
		}
	});
}
// Read local frames without playing the audio or following any URL
// found in them. The only recognized data is an editable Voice.png QR.
async function readMovie(file: File, signal?: AbortSignal): Promise<Scan> {
	const video = document.createElement('video');
	const url = URL.createObjectURL(file);
	video.playsInline = true;
	video.muted = true;
	video.preload = 'auto';
	try {
		await new Promise<void>((resolve, reject) => {
			const stop = () => {
				clearTimeout(timeout);
				signal?.removeEventListener('abort', fail);
				video.onloadeddata = video.onerror = null;
			};
			const fail = () => {
				stop();
				reject(Error('This browser could not open the clip. Try a screenshot of the QR.'));
			};
			const timeout = setTimeout(fail, 12000);
			signal?.addEventListener('abort', fail, { once: true });
			video.onloadeddata = () => {
				stop();
				resolve();
			};
			video.onerror = fail;
			video.src = url;
			video.load();
		});
		signal?.throwIfAborted();
		if (!video.videoWidth || video.videoWidth * video.videoHeight > 16e6)
			throw Error('Use a smaller clip or a screenshot of the card.');
		const duration = Number.isFinite(video.duration) ? video.duration : 2;
		for (const time of [0, Math.min(0.4, duration / 4), duration / 2]) {
			signal?.throwIfAborted();
			if (time && !(await seekFrame(video, time, signal))) break;
			const bitmap = await createImageBitmap(video).catch(() => undefined);
			if (!bitmap) continue;
			try {
				const scan = recover(bitmap);
				if (scan)
					return {
						message: scan.message,
						art: scan.card ? recoveredPhoto(bitmap, scan.message) : undefined,
					};
			} finally {
				bitmap.close();
			}
		}
		signal?.throwIfAborted();
		throw Error('No readable voice QR in this clip. Drop the original picture or a clear screenshot.');
	} finally {
		video.removeAttribute('src');
		video.load();
		URL.revokeObjectURL(url);
	}
}
export async function readImage(file: File, signal?: AbortSignal): Promise<Scan> {
	if (file.size >= 32 && file.size <= 64 * 1024 * 1024) {
		const header = new DataView(await file.slice(0, 12).arrayBuffer());
		signal?.throwIfAborted();
		if (header.getUint32(4) === 0x66747970 || header.getUint32(0) === 0x1a45dfa3)
			return readMovie(file, signal);
	}
	if (file.size > 16 * 1024 * 1024 || file.size < 32) throw Error('Choose a PNG or photo up to 16 MB.');
	const v = new DataView(await file.slice(0, 33).arrayBuffer());
	const png = isPNG(v);
	const kind = png
		? 'image/png'
		: v.getUint16(0) === 0xffd8
			? 'image/jpeg'
			: v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250
				? 'image/webp'
				: '';
	if (!kind)
		throw Error('Choose a PNG voice card, JPEG or WebP. Open a talking SVG directly in a new tab.');
	let card: Card | undefined;
	if (png) {
		const w = v.getUint32(16),
			h = v.getUint32(20);
		if (!w || !h || w * h > 48e6 || w > 16384 || h > 16384)
			throw Error('Use a PNG up to 48 megapixels.');
		if (w === WIDTH && h === HEIGHT && v.getUint8(25) === 3) {
			const voice = await readCard(file);
			return { voice, profile: await identify(voice.embeddings) };
		}
		if (w === SIZE && h === SIZE) {
			card = await unpack(new Uint8Array(await file.arrayBuffer()));
			if (card && !card.cover) return { card };
		}
	}
	let bmp: ImageBitmap;
	try {
		bmp = await createImageBitmap(new Blob([file], { type: kind }));
	} catch {
		throw Error('Could not open this picture. Try a different PNG or JPEG.');
	}
	try {
		if (bmp.width * bmp.height > 48e6) throw Error('Please choose a smaller photo.');
		if (card) return { card, art: crop(bmp, true) };
		const scan = recover(bmp);
		if (scan)
			return { message: scan.message, art: scan.card ? recoveredPhoto(bmp, scan.message) : undefined };
		// A re-export of a Caramel card may change the palette type to RGBA.
		if (png && bmp.width === WIDTH && bmp.height === HEIGHT) {
			try {
				const voice = await readCard(file);
				return { voice, profile: await identify(voice.embeddings) };
			} catch {
				// Refuse a damaged voice strip instead of silently using a different voice.
				const g = document.createElement('canvas').getContext('2d')!;
				g.drawImage(bmp, 48, 233, 24, 24, 0, 0, 24, 24);
				const data = g.getImageData(0, 0, 24, 24).data;
				let dark = 0;
				for (let i = 0; i < data.length; i += 4)
					if (data[i] < 85 && data[i + 1] < 70 && data[i + 2] < 55) dark++;
				if (dark > 530) throw Error('That Caramel print is damaged. Try the original PNG.');
			}
		}
		return { art: crop(bmp) };
	} finally {
		bmp.close();
	}
}
export function download(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob),
		a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}
// Only rasterize the visible crop. The original file (and any EXIF data)
// is never placed in a scripted document. All markup is from our template.
export function albumCover(source: string, art: HTMLCanvasElement) {
	const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
	const face = doc.getElementById('face');
	if (!face) throw Error('Could not find this player’s label.');
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 480;
	const ctx = canvas.getContext('2d')!;
	ctx.imageSmoothingQuality = 'high';
	ctx.beginPath();
	ctx.arc(240, 240, 240, 0, Math.PI * 2);
	ctx.clip();
	ctx.drawImage(art, (SIZE - ART) / 2, 0, ART, ART, 0, 0, 480, 480);
	const image = doc.createElementNS('http://www.w3.org/2000/svg', 'image');
	image.setAttribute('x', '-82');
	image.setAttribute('y', '-82');
	image.setAttribute('width', '164');
	image.setAttribute('height', '164');
	image.setAttribute('href', canvas.toDataURL('image/png'));
	face.setAttribute('display', 'none');
	face.after(image);
	return (
		'<?xml version="1.0" encoding="UTF-8"?>\n' +
		new XMLSerializer().serializeToString(doc.documentElement)
	);
}
