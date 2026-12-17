import { namesFor } from '../natural/assets';
import type { VoiceModel } from '../player/codec';

/** Fill only a trusted, locally built player. Divide base64 into small XML
 * nodes to stay under per-node limits in strict browser XML parsers. */
export function naturalPlayer(template: string, { tone, assets }: VoiceModel) {
	const doc = new DOMParser().parseFromString(template, 'image/svg+xml');
	const model = doc.getElementById('natural-model');
	const label = doc.getElementById('voiceName');
	const root = doc.documentElement;
	if (
		!model ||
		model.parentNode !== root ||
		model.localName !== 'metadata' ||
		model.hasChildNodes() ||
		!label ||
		root.localName !== 'svg' ||
		root.namespaceURI !== 'http://www.w3.org/2000/svg'
	)
		throw Error('Invalid Natural player template.');
	for (const name of namesFor(tone)) {
		const data = new Uint8Array(assets[name]);
		if (!data.length) throw Error('Missing Natural model file.');
		const step = 3 * 8192;
		for (let p = 0; p < data.length;) {
			const node = doc.createElementNS(root.namespaceURI, 'metadata');
			node.setAttribute('data-file', name);
			let block = '';
			for (let n = 0; n < 30 && p < data.length; n++, p += step)
				block += btoa(String.fromCharCode(...data.subarray(p, p + step)));
			node.textContent = block;
			model.appendChild(node);
		}
	}
	model.setAttribute('data-voice', tone);
	label.textContent = tone.charAt(0).toUpperCase() + tone.slice(1) + ' · English · 24 kHz';
	return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(root);
}
