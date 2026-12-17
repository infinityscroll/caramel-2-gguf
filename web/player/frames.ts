import { SIZE, ART, voiceCode, type Speaker } from './codec';
import { printCaption, renderArt, portrait, type WordTime } from './art';

export type Scene = {
	text: string;
	profile: Speaker;
	tone?: string;
	cover?: HTMLCanvasElement;
	privateTake: boolean;
	pcm: Float32Array;
	rate: number;
	words?: WordTime[];
};
// Measure the actual samples around a frame's center. The output stays in
// sync even when the encoder renders faster or slower than real time.
function rms(pcm: Float32Array, start: number, end: number) {
	let sum = 0;
	const a = Math.max(0, Math.floor(start)),
		b = Math.min(pcm.length, Math.floor(end));
	for (let i = a; i < b; i++) sum += pcm[i] * pcm[i];
	return Math.sqrt(sum / Math.max(1, b - a));
}
export function makePainter({ text, profile, tone, cover, privateTake, pcm, rate, words }: Scene) {
	// A private Caramel voice print is itself reusable. Never copy its strip,
	// checksum, name or voice code to video. Use a fixed public illustration.
	if (privateTake) {
		profile = voiceCode(new Uint8Array(88));
		cover = undefined;
		tone = undefined;
	}
	const still = document.createElement('canvas');
	still.width = still.height = SIZE;
	const g = still.getContext('2d', { alpha: false })!;
	if (cover) renderArt(g, cover);
	const highlight = printCaption(g, profile, text, tone, privateTake);
	const sprites = new Map<number, HTMLCanvasElement>();
	const bars = Array.from({ length: 33 }, (_, i) =>
		Math.max(
			3,
			Math.round(
				28 * Math.min(1, rms(pcm, (pcm.length * i) / 33, (pcm.length * (i + 1)) / 33) ** 0.6 * 2.6),
			),
		),
	);
	return (ctx: CanvasRenderingContext2D, seconds: number) => {
		const p = Math.min(1, (seconds * rate) / pcm.length);
		const value = rms(pcm, (seconds - 0.017) * rate, (seconds + 0.032) * rate);
		const open = Math.min(3, Math.floor(value ** 0.66 * 10 + 0.33));
		const blink = seconds % 3.8 > 1.76 && seconds % 3.8 < 1.88;
		if (!cover) {
			const key = (blink ? 10 : 0) + open;
			if (!sprites.has(key)) sprites.set(key, portrait(profile, open, blink));
			renderArt(g, sprites.get(key)!);
		}
		highlight(words, seconds);
		// The scan targets and text are stationary. Even paused or heavily
		// recompressed frames can be fed back into the player.
		g.fillStyle = '#fff9e8';
		g.fillRect(679, ART + 362, 190, 89);
		for (const [i, h] of bars.entries()) {
			g.fillStyle = i / 33 <= p ? '#e94e18' : '#cdc7b9';
			g.fillRect(680 + 5 * i, ART + 407 - h, 3, 2 * h);
		}
		g.fillStyle = '#cac5bb';
		g.fillRect(48, ART + 345, SIZE - 96, 4);
		g.fillStyle = '#e94e18';
		g.fillRect(48, ART + 345, Math.round((SIZE - 96) * p), 4);
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(still, 0, 0, ctx.canvas.width, ctx.canvas.height);
	};
}
