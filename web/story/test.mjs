import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { openStory, BYTES } from '../../docs/live/story/worker.mjs';

const pack = readFileSync(
	process.env.STORY_PACK ?? new URL('../../docs/live/story/story.bin', import.meta.url),
);
const model = await openStory(pack);
const prompt = 'One morning, the picture on the wall began to talk.';
const write = (args = {}) => {
	const pieces = [];
	model.write({ prompt, seed: 42, max: 102, ...args }, (s) => pieces.push(s));
	return pieces;
};

test('the full release fits in 25 MB and only accepts authentic bytes', async () => {
	assert.equal(pack.length, BYTES);
	assert(
		pack.length + readFileSync(new URL('../../docs/live/story/worker.mjs', import.meta.url)).length <
			25e6,
	);
	await assert.rejects(openStory(pack.subarray(1)), /size/i);
	const damaged = Buffer.from(pack);
	const mid = damaged.length >> 1;
	damaged[mid] ^= 1;
	try {
		await assert.rejects(openStory(damaged), /SHA-256/);
	} finally {
		damaged[mid] ^= 1;
	}
});

test('matches pinned SentencePiece IDs, including double spaces and UTF-8 fallback', () => {
	assert.deepEqual(
		model.tokens.encode('Once upon a time, there was a little fox'),
		[1, 432, 440, 261, 403, 8107, 406, 286, 261, 394, 1645],
	);
	assert.deepEqual(model.tokens.encode(' A  new friend.'), [1, 8085, 388, 8085, 547, 363, 8099]);
	assert.deepEqual(
		model.tokens.encode('Hello… world 🐴'),
		[1, 316, 2312, 8160, 1546, 8085, 243, 162, 147, 183],
	);
});

test('emits continuation pieces only and starts each story with a fresh cache position', () => {
	const first = write(),
		text = first.join('');
	assert(first.length > 20 && first.length <= 102);
	assert(!text.includes(prompt));
	assert.match(text, /^ It said,/);
	assert.match(text, /The picture jumped off the wall and became real!$/);
	assert.notDeepEqual(write({ seed: 123 }), first);
	assert.equal(write({ max: 1 }).length, 1);
	assert.deepEqual(write(), first);
});

test('invalid inputs fail before synthesis', () => {
	for (const args of [
		{ max: 0 },
		{ max: 513 },
		{ max: 4.2 },
		{ seed: NaN },
		{ prompt: ' ' },
		{ prompt: 'a '.repeat(550) },
	])
		assert.throws(() => write(args));
});
