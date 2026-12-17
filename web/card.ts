/** A Caramel voice card is an ordinary lossless PNG. The colored print on
 * its face contains all its model data. No metadata, executable code or
 * original audio is required to recover the Q4_0 speaker vectors.
 */
export interface VoicePrint {
	name: string;
	embeddings: Uint8Array;
}
export const WIDTH = 1056,
	HEIGHT = 580;
export const LEFT = 48,
	TOP = 233,
	STRIP = 960,
	DEPTH = 192;
const ROW = 1152,
	COL = 12,
	SLOTS = STRIP / COL - 1;
const identifier = '36404103ff96fcec';
const enc = new TextEncoder();
const ascii = (b: Uint8Array) => new TextDecoder('ascii').decode(b);
const magic = 'CARAMEL1' + identifier;
const explanation =
	'Choose an original Caramel voice card. Screenshots, resized images and JPEGs cannot be read.';
function ensure(ok: unknown): asserts ok {
	if (!ok) throw Error(explanation);
}
function validate(name: string, bytes: Uint8Array) {
	ensure(/^[a-z][a-z0-9_-]{0,23}$/.test(name) && !['reference', 'ada', 'emil', 'sage'].includes(name));
	const n = bytes.length / ROW;
	ensure(Number.isInteger(n) && n >= 15 && n <= 77);
	// Q4_0 stores a signed half scale per group of 32 values. Refuse
	// non-finite or extreme coefficients before reaching the numeric kernels.
	for (let off = 0; off < bytes.length; off += 18)
		ensure((((bytes[off + 1] & 127) << 8) | bytes[off]) <= 0x5000);
}
const packHash = async (h: Uint8Array, b: Uint8Array) => {
	const data = new Uint8Array(50 + b.length);
	data.set(h.subarray(0, 50));
	data.set(b, 50);
	return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
};
type RGB = [number, number, number];
export const colors: RGB[] = [];
for (let i = 0; i < 16; i++) colors.push([8 + 4 * i, 12 + 3 * i, 13 + 2 * i]);
for (let i = 0; i < 16; i++) colors.push([192 + 4 * i, 38 + 9 * i, 4 + 6 * i]);
export const stamp = (digest: Uint8Array) =>
	Array.from(digest.slice(0, 4), (v) => v.toString(16).padStart(2, '0'))
		.join('')
		.toUpperCase();
export async function print(voice: VoicePrint) {
	const { name, embeddings: b } = voice;
	validate(name, b);
	const n = b.length / ROW,
		header = new Uint8Array(ROW);
	header.set(enc.encode(magic));
	header[24] = n;
	header[25] = name.length;
	header.set(enc.encode(name), 26);
	const digest = await packHash(header, b);
	header.set(digest, 50);
	const indices = new Uint8Array(STRIP * DEPTH);
	// The outline is a visualization of the vectors, not a sound waveform.
	// Each column is one embedding. Repeated columns expand short recordings.
	for (let c = 0; c <= SLOTS; c++) {
		const row = Math.floor(((c - 1) * n) / SLOTS);
		const data = c ? b.subarray(row * ROW, (row + 1) * ROW) : header;
		const size = c <= 1 || c === SLOTS ? 0 : 7 + ((data[3] + data[83] + data[418] + c * 37) % 84);
		for (let i = 0; i < ROW; i++) {
			const x = (i * 2) % COL,
				y = Math.floor((i * 2) / COL);
			const p = y * STRIP + c * COL + x;
			const hot = x < COL - 2 && Math.abs(y + 0.5 - DEPTH / 2) < size ? 16 : 0;
			indices[p] = (data[i] & 15) + hot;
			indices[p + 1] = (data[i] >>> 4) + hot;
		}
	}
	return { indices, digest };
}
export async function readPrint(px: Uint8ClampedArray): Promise<VoicePrint> {
	ensure(px.length === STRIP * DEPTH * 4);
	function slot(c: number) {
		const bytes = new Uint8Array(ROW);
		for (let i = 0; i < ROW * 2; i++) {
			const p = (Math.floor(i / COL) * STRIP + c * COL + (i % COL)) * 4;
			const base = px[p] >= 192 ? 192 : 8;
			const v = (px[p] - base) / 4;
			ensure(Number.isInteger(v) && v >= 0 && v < 16 && px[p + 3] === 255);
			const rgb = colors[v + (base === 192 ? 16 : 0)];
			ensure(px[p + 1] === rgb[1] && px[p + 2] === rgb[2]);
			bytes[i >> 1] |= v << ((i % 2) * 4);
		}
		return bytes;
	}
	const header = slot(0);
	ensure(
		ascii(header.subarray(0, 24)) === magic &&
			header[24] >= 15 &&
			header[24] <= 77 &&
			header[25] >= 1 &&
			header[25] <= 24,
	);
	const name = ascii(header.subarray(26, 26 + header[25])),
		n = header[24];
	const embeddings = new Uint8Array(n * ROW);
	for (let i = 0; i < n; i++) embeddings.set(slot(1 + Math.ceil((i * SLOTS) / n)), i * ROW);
	validate(name, embeddings);
	const digest = await packHash(header, embeddings);
	ensure(digest.every((v, i) => v === header[50 + i]));
	return { name, embeddings };
}

export async function readCard(file: File) {
	ensure(file.size <= 2 * 1024 * 1024 && file.size >= 256);
	const bytes = new DataView(await file.slice(0, 33).arrayBuffer());
	ensure(
		bytes.getUint32(0) === 0x89504e47 &&
			bytes.getUint32(4) === 0x0d0a1a0a &&
			bytes.getUint32(8) === 13 &&
			bytes.getUint32(12) === 0x49484452,
	);
	ensure(bytes.getUint32(16) === WIDTH && bytes.getUint32(20) === HEIGHT);
	const bmp = await createImageBitmap(new Blob([file], { type: 'image/png' }), {
		colorSpaceConversion: 'none',
		imageOrientation: 'none',
	});
	try {
		ensure(bmp.width === WIDTH && bmp.height === HEIGHT);
		const c = document.createElement('canvas');
		c.width = STRIP;
		c.height = DEPTH;
		const ctx = c.getContext('2d')!;
		ctx.drawImage(bmp, -LEFT, -TOP);
		return await readPrint(ctx.getImageData(0, 0, STRIP, DEPTH).data);
	} finally {
		bmp.close();
	}
}
