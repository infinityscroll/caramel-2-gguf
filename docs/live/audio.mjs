// Kitten's isolated phrases have padding on both ends. Remove quiet
// margins, preserving low-energy consonants and some breathing room.
export function trimNatural(samples) {
	const block = 240; // 10 ms at 24 kHz
	const margin = Math.min(13200, Math.floor(samples.length / 3));
	const quiet = (offset) => {
		let energy = 0;
		for (let j = offset; j < offset + block; j++) energy += samples[j] * samples[j];
		return energy < block * 0.002 ** 2;
	};
	let first = 0,
		last = samples.length;
	while (first + block <= margin && quiet(first)) first += block;
	while (last - block >= samples.length - margin && quiet(last - block)) last -= block;
	first = Math.max(0, first - 2160);
	last = Math.min(samples.length, last + 3360);
	const out = samples.subarray(first, last);
	const fade = Math.min(120, Math.floor(out.length / 2));
	for (let i = 0; i < fade; i++) {
		if (first) out[i] *= i / fade;
		if (last < samples.length) out[out.length - 1 - i] *= i / fade;
	}
	return out;
}

// PCM mono, 16 bit, little endian.
export function wavHeader(rate, bytes) {
	if (!Number.isInteger(bytes) || bytes < 0 || bytes % 2 || bytes > 0xffffffff - 36)
		throw Error('Invalid WAV length.');
	const header = new Uint8Array(44);
	const data = new DataView(header.buffer);
	const text = (offset, word) => header.set(new TextEncoder().encode(word), offset);
	text(0, 'RIFF');
	data.setUint32(4, bytes + 36, true);
	text(8, 'WAVEfmt ');
	data.setUint32(16, 16, true);
	data.setUint16(20, 1, true);
	data.setUint16(22, 1, true);
	data.setUint32(24, rate, true);
	data.setUint32(28, rate * 2, true);
	data.setUint16(32, 2, true);
	data.setUint16(34, 16, true);
	text(36, 'data');
	data.setUint32(40, bytes, true);
	return header;
}
