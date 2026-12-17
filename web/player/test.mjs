import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { codec } from './module.mjs';
const { profiles, pack, unpack, parseLink, link, checkedText, HOME, demo } = codec;
function png(profile) {
	return readFileSync(new URL('../../docs/' + demo(profile) + '.png', import.meta.url));
}
function inspect(data) {
	const chunks = [];
	for (let i = 8; i < data.length;) {
		const size = data.readUInt32BE(i);
		const name = data.toString('ascii', i + 4, i + 8);
		const end = i + size + 12;
		assert.ok(end <= data.length);
		assert.equal(crc32(data.subarray(i + 4, end - 4)), data.readUInt32BE(end - 4));
		chunks.push({ name, i, end });
		i = end;
	}
	const marker = chunks.find((c) => c.name === 'caRM');
	assert.equal(chunks.filter((c) => c.name === 'caRM').length, 1);
	assert.equal(chunks.at(-1).name, 'IEND');
	return marker;
}
const bare = (picture) => {
	const { i, end } = inspect(picture);
	return Buffer.concat([picture.subarray(0, i), picture.subarray(end)]);
};
for (const profile of profiles)
	test('actual ' + profile + ' PNG holds two pinned weight sets and a mutable line', async () => {
		const bytes = png(profile),
			card = await unpack(bytes);
		const pixels = bare(bytes);
		assert.equal(await unpack(pixels), undefined);
		assert.equal(card.profile, profile);
		assert.equal(card.weights.length, 745776);
		assert.equal(card.voice.embeddings.length % 1152, 0);
		assert.deepEqual(Buffer.from(await pack(pixels, card)), bytes);
		const text = 'Try an ampersand & quotation marks "like this".';
		const next = Buffer.from(await pack(pixels, { ...card, text }));
		assert.deepEqual(await unpack(next), { ...card, text });
		assert.deepEqual(bare(next), pixels);
		await assert.rejects(pack(bytes, card));
		const other = await unpack(png(profile === 'ada' ? 'captain' : 'ada'));
		await assert.rejects(pack(pixels, { ...card, weights: other.weights }));
		await assert.rejects(pack(pixels, { ...card, voice: other.voice }));
	});
test('reject SHA-256 mismatch even if the private chunk checksum is valid', async () => {
	const saved = png('captain');
	const { i, end } = inspect(saved);
	for (const at of [i + 8, i + 9, i + 10, i + 11, i + 12, i + 15, i + 139, end - 88]) {
		const data = Buffer.from(saved);
		data[at] ^= 128;
		data.writeUInt32BE(crc32(data.subarray(i + 4, end - 4)), end - 4);
		await assert.rejects(unpack(data));
	}
});
test('reject oversized chunks, trailing bytes, invalid dimensions, missing payload and corrupt CRC', async () => {
	const data = png('ada');
	const { i, end } = inspect(data);
	const early = Buffer.from(data);
	early.writeUInt32BE(0xffffffff, i);
	const dup = Buffer.concat([data.subarray(0, end), data.subarray(i)]);
	for (const invalid of [
		early,
		dup,
		data.subarray(0, 8),
		data.subarray(0, end - 999),
		Buffer.concat([data, Buffer.of(0)]),
	])
		await assert.rejects(unpack(invalid));
	for (const at of [0, 13, 16, 23, end - 2]) {
		const invalid = Buffer.from(data);
		invalid[at] ^= 1;
		await assert.rejects(unpack(invalid));
	}
});
test('a QR or link contains only an editable message for a public voice', () => {
	for (const text of [
		'Hello!',
		'Tea + cake & "coffee" #tea?',
		'One <image> & </textarea>.',
		'X'.repeat(180),
		'A little ☀️ for you.',
	]) {
		const url = link({ profile: 'ada', text });
		assert.deepEqual(parseLink(url), { profile: 'ada', text });
		assert.equal(new URL(url).search, '');
		assert.equal(new URL(url).pathname, new URL(HOME).pathname);
	}
	for (const u of [
		'https://example.com/#captain=hey',
		'javascript:alert(1)',
		HOME + '#admin=ok',
		HOME + '#ada=a&ada=b',
		HOME + '#ada=hi&captain=hi',
		HOME + '#ada=',
		'',
	])
		assert.equal(parseLink(u), undefined);
	assert.throws(() => checkedText('...'));
	assert.throws(() => checkedText('a'.repeat(181)));
	assert.equal(checkedText(' Hello\n\tworld! '), 'Hello world!');
});
test('unrelated files and private identifiers cannot be treated as public voices', async () => {
	const known = await unpack(png('captain'));
	const spoof = known.voice.embeddings.slice();
	spoof[0] ^= 1;
	assert.equal(await codec.identify(spoof), undefined);
	assert.equal(await codec.identify(known.voice.embeddings), 'captain');
});
