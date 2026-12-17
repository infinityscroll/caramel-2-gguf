import vocab from './vocab.json';
const alphabet: Record<string, number> = vocab;
type Dict = Record<string, string>;
type Span = { word: string; start: number; end: number };
export type Phrase = { ids: number[]; words: Span[] };
const small =
	'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
		' ',
	);
const tens = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const letters =
	'ˈA bˈi sˈi dˈi ˈi ˈɛf ʤˈi ˈAʧ ˈI ʤˈA kˈA ˈɛl ˈɛm ˈɛn ˈO pˈi kjˈu ˈɑɹ ˈɛs tˈi jˈu vˈi dˈʌbəljˌu ˈɛks wˈI zˈi'.split(
		' ',
	);
const initialism =
	/^(ai|api|cpu|css|gpu|html|http|https|js|llm|mp|onnx|pdf|png|qr|svg|tts|ui|url|usb|vpn|www)$/;
const aliases: Dict = { '%': 'percent', '&': 'and', '@': 'at', '+': 'plus', '=': 'equals' };
function cardinal(n: number): string[] {
	if (n < 20) return [small[n]];
	if (n < 100) return [tens[Math.floor(n / 10)], ...(n % 10 ? [small[n % 10]] : [])];
	const [scale, name] =
		n >= 1e9
			? ([1e9, 'billion'] as const)
			: n >= 1e6
				? ([1e6, 'million'] as const)
				: n >= 1e3
					? ([1e3, 'thousand'] as const)
					: ([100, 'hundred'] as const);
	return [...cardinal(Math.floor(n / scale)), name, ...(n % scale ? cardinal(n % scale) : [])];
}
function expandNumber(word: string) {
	const [whole, fraction] = word.replaceAll(',', '').split('.');
	const digits = (text: string) => [...text].map((c) => small[Number(c)]);
	const main = whole.length > 10 || whole.startsWith('0') ? digits(whole) : cardinal(Number(whole));
	return fraction ? [...main, 'point', ...digits(fraction)] : main;
}
function pronounce(word: string, dict: Dict): string {
	const lower = word.toLowerCase();
	if (/^\d/.test(word))
		return expandNumber(word)
			.map((w) => pronounce(w, dict))
			.join(' ');
	if (Object.hasOwn(aliases, word)) return pronounce(aliases[word], dict);
	if (!initialism.test(lower) && Object.hasOwn(dict, lower)) return dict[lower];
	// Unknown names and abbreviations are spelled. No cloud or eSpeak fallback.
	return [...lower]
		.filter((c) => c >= 'a' && c <= 'z')
		.map((c) => letters[c.charCodeAt(0) - 97])
		.join(' ');
}
export function phrases(text: string, dict: Dict) {
	if (typeof text !== 'string' || text.length > 1000)
		throw Error('Please use a shorter English passage.');
	const normalized = text
		.normalize('NFKD')
		.replace(/\p{M}+/gu, '')
		.replaceAll('’', "'")
		.replace(/[–—]/g, ',');
	const tokens =
		normalized.match(
			/[A-Za-z]+(?:'[A-Za-z]+)*|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|[.!?,;:%&@+=]/gu,
		) ?? [];
	const result: Phrase[] = [];
	let ids = [0],
		words: Span[] = [],
		total = 0;
	function finish() {
		if (!words.length) return;
		if (ids.at(-1) !== alphabet['.'] && ids.at(-1) !== alphabet['?'] && ids.at(-1) !== alphabet['!'])
			ids.push(alphabet['.']);
		ids.push(10, 0);
		total += ids.length;
		if (total > 1800) throw Error('Please split this into shorter English passages.');
		result.push({ ids, words });
		ids = [0];
		words = [];
	}
	for (const word of tokens) {
		if (/^[.!?,;:]$/.test(word)) {
			if (words.length) {
				if (ids.length === words.at(-1)!.end) ids.push(alphabet[word]);
				if (/[.!?]/.test(word)) finish();
			}
			continue;
		}
		const sounds = [...pronounce(word, dict)].map((ch) => alphabet[ch]).filter((id) => id !== undefined);
		if (!sounds.length) continue;
		if (sounds.length > 190) throw Error('Split long numbers or unfamiliar names into shorter words.');
		if (ids.length + sounds.length > 225) finish();
		if (words.length) ids.push(alphabet[' ']);
		const start = ids.length;
		ids.push(...sounds);
		words.push({ word, start, end: ids.length });
	}
	finish();
	if (!result.length) throw Error('Enter English words or numbers to say.');
	return result;
}
