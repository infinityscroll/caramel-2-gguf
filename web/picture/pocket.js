/**
 * Personalize the trusted, same-origin Pocket.txt build artifact. The result is
 * a private file for download. Never use an uploaded SVG as the template.
 *
 * @param {string} template
 * @param {Uint8Array} bytes Final compiled weights, not a recording or profile.
 * @returns {string}
 */
export function pocketPlayer(template, bytes) {
	const size = 745776;
	if (!(bytes instanceof Uint8Array) || bytes.byteLength !== size)
		throw Error('Expected a compiled Pocket voice.');
	const doc = new DOMParser().parseFromString(template, 'image/svg+xml');
	const root = doc.documentElement;
	const data = doc.getElementById('pocket-model');
	if (
		root.localName !== 'svg' ||
		root.namespaceURI !== 'http://www.w3.org/2000/svg' ||
		data?.localName !== 'metadata' ||
		data.parentNode !== root ||
		data.namespaceURI !== root.namespaceURI ||
		data.getAttribute('data-bytes') !== String(size) ||
		data.hasChildNodes() ||
		doc.querySelectorAll('#pocket-model').length !== 1
	)
		throw Error('Expected a fresh Pocket player template.');

	// Keep each chunk divisible by three so base64 padding only occurs at the end.
	const step = 3 * 8192;
	let encoded = '';
	for (let i = 0; i < size; i += step)
		encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + step)));
	data.textContent = encoded;
	return (
		'<?xml version="1.0" encoding="UTF-8"?>\n' +
		new XMLSerializer().serializeToString(root)
	);
}
