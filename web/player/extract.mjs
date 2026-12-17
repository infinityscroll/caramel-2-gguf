/** Extract the actual TTS weights and speaker rows from the two public
 * pictures for an offline rebuild. The manifest pins both hashes. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { codec } from './module.mjs';
const out = process.argv[2] || 'build/lite';
mkdirSync(out, { recursive: true });
for (const profile of codec.profiles) {
	const file = new URL('../../docs/' + codec.demo(profile) + '.png', import.meta.url);
	const card = await codec.unpack(readFileSync(file));
	if (!card || card.profile !== profile) throw Error('Missing voice data: ' + file.pathname);
	writeFileSync(join(out, profile + '.bin'), card.weights);
	writeFileSync(join(out, profile + '.q4'), card.voice.embeddings);
	console.log(
		profile,
		card.weights.length,
		'weight bytes',
		card.voice.embeddings.length,
		'prompt bytes',
	);
}
