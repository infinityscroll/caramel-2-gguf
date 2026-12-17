// The idle illustration is a 96-bin envelope of one example Qwen run.
// It is cleared before any measurement and replaced by real audio samples.
const example = [
	77, 83, 39, 28, 70, 64, 34, 22, 9, 9, 3, 33, 70, 78, 77, 64, 8, 48, 27, 50, 19, 10, 30, 15, 74, 49, 33,
	19, 25, 5, 3, 45, 87, 62, 85, 143, 100, 66, 40, 20, 100, 49, 110, 110, 41, 48, 83, 41, 45, 56, 24, 3,
	3, 82, 78, 34, 48, 96, 82, 33, 51, 51, 25, 38, 44, 50, 21, 41, 58, 39, 56, 66, 28, 12, 3, 3, 48, 64,
	72, 66, 79, 46, 48, 47, 22, 49, 32, 74, 22, 83, 36, 79, 56, 14, 3, 3,
];
export function meter(canvas) {
	const ctx = canvas.getContext('2d');
	let bars = example,
		head = 1;
	function draw() {
		const w = canvas.clientWidth,
			h = canvas.clientHeight,
			d = Math.min(2, devicePixelRatio || 1);
		if (!w || !h) return;
		if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
			canvas.width = Math.round(w * d);
			canvas.height = Math.round(h * d);
			ctx.setTransform(d, 0, 0, d, 0, 0);
		}
		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = '#3a423d';
		for (let i = 0; i < w; i += 12) for (let j = (h / 2) % 12; j < h; j += 12) ctx.fillRect(i, j, 1, 1);
		const n = Math.floor(w / 4.5),
			step = w / n;
		for (let i = 0; i < n; i++) {
			const from = Math.floor((i * bars.length) / n),
				to = Math.max(from + 1, Math.floor(((i + 1) * bars.length) / n));
			let height = 0;
			for (let j = from; j < to; j++) height = Math.max(height, bars[j] || 0);
			const size = Math.max(2, Math.min(0.97, height / 115) * h);
			ctx.fillStyle = i / n <= head ? '#ff8656' : '#71635a';
			ctx.fillRect(i * step + 0.6, (h - size) / 2, step - 1.55, size);
		}
		if (head > 0 && head < 1) {
			ctx.fillStyle = '#ffebce';
			ctx.fillRect(w * head - 1, 0, 1.5, h);
		}
	}
	new ResizeObserver(draw).observe(canvas);
	draw();
	return {
		start() {
			bars = [];
			head = 0;
			draw();
		},
		add(values, rate) {
			const bin = rate / 50;
			for (let i = 0; i < values.length; i += bin) {
				let sum = 0;
				const stop = Math.min(i + bin, values.length);
				for (let j = i; j < stop; j++) sum += values[j] ** 2;
				bars.push(Math.pow(Math.sqrt(sum / (stop - i)) * 8, 0.7) * 85);
			}
		},
		position(p) {
			head = p;
			draw();
		},
	};
}
