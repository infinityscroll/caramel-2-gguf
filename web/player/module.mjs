import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
// Compile the public TS reader once for CLI utilities and headless tests.
const { outputFiles } = await build({
	entryPoints: [fileURLToPath(new URL('./codec.ts', import.meta.url))],
	platform: 'node',
	write: false,
	bundle: true,
	format: 'esm',
});
export const codec = await import(
	'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
