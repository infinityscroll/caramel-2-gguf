declare module '*.wasm' {
	const bytes: Uint8Array<ArrayBuffer>;
	export default bytes;
}
declare module '*.js';
declare function prefillSVG(
	svg: string,
	text: string,
	options?: { rate?: number; pitch?: number },
): string;
