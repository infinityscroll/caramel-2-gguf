// Pin the two public demo identities. Never add a private user's voice here.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.argv[2];
if (!dir) throw Error('Pass a folder with captain.bin, captain.q4, ada.bin and ada.q4.');
const hash = (x) => createHash('sha256').update(x).digest('hex');
const list = {};
for (const name of ['captain', 'ada']) {
	const weights = readFileSync(join(dir, name + '.bin')),
		rows = readFileSync(join(dir, name + '.q4'));
	if (
		rows.length % 1152 ||
		rows.length < 15 * 1152 ||
		rows.length > 77 * 1152 ||
		weights.length > 2_000_000
	)
		throw Error('Unexpected size');
	list[name] = { size: weights.length, sha256: hash(weights), print: hash(rows) };
}
writeFileSync(new URL('voices.json', import.meta.url), JSON.stringify(list, null, '\t') + '\n');
