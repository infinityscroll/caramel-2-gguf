/**
 * Small writers for exactly two offline WebCodecs outputs. No decoders,
 * container parsing or arbitrary source media. Times are 48 kHz sample ticks.
 */
export type Bytes = Uint8Array<ArrayBuffer>;
export type Packet = { bytes: Bytes; key: boolean };
export type Track = { packets: Packet[]; config?: Bytes; color?: VideoColorSpaceInit };
export interface Movie {
	video: Track;
	audio: Track;
	side: number;
	length: number;
}
export const RATE = 48000,
	FPS = 30;
const STEP = RATE / FPS;
const txt = (s: string) => new TextEncoder().encode(s);
const zero = (n: number) => new Uint8Array(n);
const u8 = (...n: number[]) => Uint8Array.of(...n);
const u16 = (v: number) => u8(v >>> 8, v);
function u32(...values: number[]) {
	const out = zero(4 * values.length);
	const d = new DataView(out.buffer);
	values.forEach((n, i) => d.setUint32(i * 4, n));
	return out;
}
const size = (parts: Bytes[]) => parts.reduce((n, b) => n + b.length, 0);
function join(...parts: Bytes[]) {
	const out = zero(size(parts));
	let pos = 0;
	for (const b of parts) {
		out.set(b, pos);
		pos += b.length;
	}
	return out;
}
function table(values: number[]) {
	const out = zero(4 * values.length);
	const view = new DataView(out.buffer);
	values.forEach((v, i) => view.setUint32(4 * i, v));
	return out;
}

// ISO BMFF. Baseline AVC with no reordering, one sample per chunk, fast start.
const box = (name: string, ...parts: Bytes[]) => join(u32(8 + size(parts)), txt(name), ...parts);
const full = (name: string, flags: number, ...parts: Bytes[]) => box(name, u32(flags), ...parts);
const matrix = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000);
const descriptor = (tag: number, body: Bytes) => join(u8(tag, body.length), body);

function aacEntry(config: Bytes) {
	if (!config.length || config.length > 90) throw Error('Missing AAC configuration.');
	const stream = descriptor(4, join(u8(0x40, 0x15, 0, 8, 0), u32(96000, 96000), descriptor(5, config)));
	const es = descriptor(3, join(u16(2), u8(0), stream, descriptor(6, u8(2))));
	return box(
		'mp4a',
		zero(6),
		u16(1),
		zero(8),
		u16(1),
		u16(16),
		zero(4),
		u32(RATE * 65536),
		full('esds', 0, es),
	);
}
function avcEntry(side: number, config: Bytes) {
	if (config[0] !== 1) throw Error('Missing AVC configuration.');
	return box(
		'avc1',
		zero(6),
		u16(1),
		zero(16),
		u16(side),
		u16(side),
		u32(0x480000, 0x480000, 0),
		u16(1),
		zero(32),
		u16(24),
		u16(0xffff),
		box('avcC', config),
	);
}

function mp4Track(
	video: boolean,
	side: number,
	length: number,
	packets: Packet[],
	entry: Bytes,
	offsets: number[],
	delay = 0,
) {
	const n = packets.length;
	const duration = video ? length : n * 1024;
	const tkhd = full(
		'tkhd',
		7,
		u32(0, 0, video ? 1 : 2, 0, length),
		zero(12),
		u16(video ? 0 : 256),
		zero(2),
		matrix,
		u32(video ? side * 65536 : 0, video ? side * 65536 : 0),
	);
	const edit = video ? zero(0) : box('edts', full('elst', 0, u32(1, length, delay, 65536)));
	const mdhd = full('mdhd', 0, u32(0, 0, RATE, duration), u16(0x55c4), u16(0));
	const hdlr = full(
		'hdlr',
		0,
		zero(4),
		txt(video ? 'vide' : 'soun'),
		zero(12),
		txt(video ? 'Video\0' : 'Audio\0'),
	);
	const header = video ? full('vmhd', 1, zero(8)) : full('smhd', 0, zero(4));
	const dinf = box('dinf', full('dref', 0, u32(1), full('url ', 1)));
	const keys = video ? packets.flatMap((p, i) => (p.key ? [i + 1] : [])) : [];
	const sync = video ? full('stss', 0, u32(keys.length), table(keys)) : zero(0);
	const durationTable =
		video && n > 1 && length % STEP
			? u32(2, n - 1, STEP, 1, length % STEP)
			: u32(1, n, video ? Math.min(length, STEP) : 1024);
	const stbl = box(
		'stbl',
		full('stsd', 0, u32(1), entry),
		full('stts', 0, durationTable),
		sync,
		full('stsc', 0, u32(1, 1, 1, 1)),
		full('stsz', 0, u32(0, n), table(packets.map((p) => p.bytes.length))),
		full('stco', 0, u32(n), table(offsets)),
	);
	return box('trak', tkhd, edit, box('mdia', mdhd, hdlr, box('minf', header, dinf, stbl)));
}

export function mp4({ side, length, video, audio }: Movie): Blob {
	const v = video.packets,
		a = audio.packets;
	// Complete 1024-sample AAC input blocks make the encoder's extra packets
	// observable. Core Audio emits three extra blocks for 2112 priming samples.
	const extra = a.length - Math.ceil(length / 1024);
	if (extra < 0 || extra > 3) throw Error('Unexpected AAC duration.');
	const delay = extra === 3 ? 2112 : extra * 1024;
	const ftyp = box('ftyp', txt('isom'), u32(512), txt('isomiso2avc1mp41'));
	const mvhd = full(
		'mvhd',
		0,
		u32(0, 0, RATE, length, 65536),
		u16(256),
		zero(10),
		matrix,
		zero(24),
		u32(3),
	);
	const avc = avcEntry(side, video.config ?? zero(0));
	const aac = aacEntry(audio.config ?? zero(0));
	const vo = Array(v.length).fill(0),
		ao = Array(a.length).fill(0);
	const moov = () =>
		box(
			'moov',
			mvhd,
			mp4Track(true, side, length, v, avc, vo),
			mp4Track(false, side, length, a, aac, ao, delay),
		);
	let cursor = ftyp.length + moov().length + 8;
	const parts: Bytes[] = [];
	let i = 0,
		j = 0;
	while (i < v.length || j < a.length) {
		const isVideo = j === a.length || (i < v.length && i * STEP <= j * 1024 - delay);
		if (isVideo) vo[i] = cursor;
		else ao[j] = cursor;
		const data = isVideo ? v[i++].bytes : a[j++].bytes;
		parts.push(data);
		cursor += data.length;
	}
	if (cursor >= 2 ** 32) throw Error('The clip is too large.');
	return new Blob([ftyp, moov(), u32(8 + size(parts)), txt('mdat'), ...parts], { type: 'video/mp4' });
}

// WebM. EBML sizes use a length prefix. IDs and unsigned integer values do not.
function uint(n: number) {
	if (n < 256) return u8(n);
	if (n < 65536) return u16(n);
	if (n < 2 ** 24) return u8(n >>> 16, n >>> 8, n);
	return u32(n);
}
function vint(n: number) {
	if (n < 127) return u8(n + 128);
	if (n < 16383) return u16(n + 16384);
	if (n < 2097151) return u8((n >>> 16) + 32, n >>> 8, n);
	if (n < 268435455) return u32(n + 268435456);
	return join(u8(8), u32(n));
}
function fp(n: number) {
	const out = zero(8);
	new DataView(out.buffer).setFloat64(0, n);
	return out;
}
const ebml = (id: number, ...parts: Bytes[]) => join(uint(id), vint(size(parts)), ...parts);
const num = (id: number, n: number) => ebml(id, uint(n));
const str = (id: number, s: string) => ebml(id, txt(s));
const cue = (ms: number, offset: number) =>
	ebml(0xbb, num(0xb3, ms), ebml(0xb7, num(0xf7, 1), ebml(0xf1, u32(offset))));

export function webm({ side, length, video, audio }: Movie): Blob {
	const head = audio.config?.slice();
	if (!head || head.length < 19 || new TextDecoder().decode(head.subarray(0, 8)) !== 'OpusHead')
		throw Error('Missing Opus configuration.');
	// Keep the complete Opus chain and skip the extra silent priming block.
	const skip = head[10] + head[11] * 256 + 960;
	head[10] = skip & 255;
	head[11] = skip >>> 8;
	const header = ebml(
		0x1a45dfa3,
		num(0x4286, 1),
		num(0x42f7, 1),
		num(0x42f2, 4),
		num(0x42f3, 8),
		str(0x4282, 'webm'),
		num(0x4287, 4),
		num(0x4285, 2),
	);
	const info = ebml(
		0x1549a966,
		num(0x2ad7b1, 1000000),
		str(0x4d80, 'Caramel'),
		str(0x5741, 'Caramel'),
		ebml(0x4489, fp((length * 1000) / RATE)),
	);
	const color = video.color;
	const colour =
		color?.matrix === 'bt709'
			? ebml(
					0x55b0,
					num(0x55b1, 1),
					num(0x55b9, color.fullRange ? 2 : 1),
					num(0x55ba, color.transfer === 'iec61966-2-1' ? 13 : 1),
					num(0x55bb, 1),
				)
			: zero(0);
	const tracks = ebml(
		0x1654ae6b,
		ebml(
			0xae,
			num(0xd7, 1),
			num(0x73c5, 1),
			num(0x83, 1),
			num(0x9c, 0),
			str(0x86, 'V_VP8'),
			num(0x23e383, Math.round(1e9 / FPS)),
			ebml(0xe0, num(0xb0, side), num(0xba, side), colour),
		),
		ebml(
			0xae,
			num(0xd7, 2),
			num(0x73c5, 2),
			num(0x83, 2),
			num(0x9c, 0),
			str(0x86, 'A_OPUS'),
			ebml(0x63a2, head),
			num(0x56aa, Math.round((skip * 1e9) / RATE)),
			num(0x56bb, 80000000),
			ebml(0xe1, ebml(0xb5, fp(RATE)), num(0x9f, 1)),
		),
	);
	const v = video.packets;
	const end = Math.ceil((length + skip) / 960);
	const a = audio.packets.slice(0, end);
	if (a.length < end) throw Error('Incomplete Opus track.');
	const tail = Math.round(((end * 960 - length - skip) * 1e9) / RATE);
	const clusters: Bytes[] = [],
		times: number[] = [];
	let blocks: Bytes[] = [];
	let i = 0,
		j = 0,
		start = 0;
	const finish = () => {
		if (blocks.length) clusters.push(ebml(0x1f43b675, num(0xe7, start), ...blocks));
	};
	while (i < v.length || j < a.length) {
		const isVideo = j === a.length || (i < v.length && i * STEP <= j * 960);
		const ms = Math.round(((isVideo ? i * STEP : j * 960) * 1000) / RATE);
		const packet = isVideo ? v[i++] : a[j++];
		if (isVideo && packet.key) {
			finish();
			blocks = [];
			start = ms;
			times.push(start);
		}
		const prefix = join(u8(isVideo ? 0x81 : 0x82), u16(ms - start));
		if (!isVideo && j === end && tail > 0)
			blocks.push(ebml(0xa0, ebml(0xa1, prefix, u8(0), packet.bytes), ebml(0x75a2, u32(tail))));
		else blocks.push(ebml(0xa3, prefix, u8(!isVideo || packet.key ? 128 : 0), packet.bytes));
	}
	finish();
	// Place the seek table before the media. Fixed-width offsets keep its size stable.
	const cues = times.map((t) => cue(t, 0));
	let offset = info.length + tracks.length + ebml(0x1c53bb6b, ...cues).length;
	times.forEach((t, i) => {
		cues[i] = cue(t, offset);
		offset += clusters[i].length;
	});
	const index = ebml(0x1c53bb6b, ...cues);
	return new Blob([header, uint(0x18538067), vint(offset), info, tracks, index, ...clusters], {
		type: 'video/webm',
	});
}
