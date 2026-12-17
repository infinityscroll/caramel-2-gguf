// Adapted from Khromov's WebGPU port via Caramel Cast. This version reads
// packed GGUF tensors, pre-fills virtual tokens and uses the folded time bias.
import { fastPlan, HISTORY_ROWS, recordFast } from './sampler';
import { Gpu, Program, UniformArena, cols, rows, view, type View } from './gpu';
import { guidanceSchedule, ropeTables, sinEmb, type ScheduleName } from './math';
import { Ops, type Linear, type Pos, type Rope } from './ops';
import { Loader, embed, floats, get, type Gguf } from './weights';

export interface StackCfg {
	hidden_size: number;
	intermediate_size: number;
	num_layers: number;
	num_heads: number;
	head_dim: number;
}

export interface CaramelConfig {
	sample_rate: number;
	patch_size: number;
	feat_dim: number;
	max_length: number;
	fsq_dim: number;
	fsq_scale: number;
	backbone: StackCfg & {
		vocab_size: number;
		num_kv_heads: number;
		rms_eps: number;
		rope_theta: number;
		max_pos: number;
		rope_orig_max_pos: number;
		rope_short_factor: number[];
		rope_long_factor: number[];
		residual_layers: number;
		residual_no_rope: boolean;
	};
	encoder: StackCfg;
	flow: StackCfg;
	vocoder_rates: number[];
}

interface Layer {
	ln1: GPUBuffer;
	ln2: GPUBuffer;
	qkv: Linear;
	o: Linear;
	gu: Linear;
	down: Linear;
}

export interface Stack {
	layers: Layer[];
	norm: GPUBuffer;
	hidden: number;
	inter: number;
	heads: number;
	kvh: number;
	eps: number;
}

/** Scratch buffers for running a stack on up to M rows (B sequences of L tokens, S key slots). */
interface StackScratch {
	hn: GPUBuffer;
	qkv: GPUBuffer;
	attn: GPUBuffer;
	scores: GPUBuffer;
	gu: GPUBuffer;
	act: GPUBuffer;
}

/** The acoustic model (everything except the vocoder), resident on the GPU. */
export class AcousticModel {
	readonly cfg: CaramelConfig;
	readonly gpu: Gpu;
	readonly ops: Ops;

	base!: Stack;
	residual!: Stack;
	encoder!: Stack;
	decoder!: Stack;
	enc = {} as { inProj: Linear; special: GPUBuffer };
	est = {} as { inProj: Linear; condProj: Linear; outProj: Linear; t1: Linear; t2: Linear };
	fsqIn!: Linear;
	fsqOut!: Linear;
	encToLm!: Linear;
	lmToDit!: Linear;
	resToDit!: Linear;
	fusion!: Linear;
	stopProj!: Linear;
	stopHead!: Linear;
	lmRope!: Rope;
	localRope!: Rope;

	private embeddings: Uint8Array;
	private constructor(gpu: Gpu, ops: Ops, cfg: CaramelConfig, embeddings: Uint8Array) {
		this.gpu = gpu;
		this.ops = ops;
		this.cfg = cfg;
		this.embeddings = embeddings;
	}
	static async load(gpu: Gpu, ops: Ops, main: Gguf, audio: Gguf, progress: () => void) {
		const local = {
			hidden_size: 1024,
			intermediate_size: 4096,
			num_layers: 12,
			num_heads: 16,
			head_dim: 128,
		};
		const b = {
			vocab_size: get(main, 'token_embd.weight').shape[0],
			hidden_size: 2048,
			intermediate_size: 3072,
			num_layers: 14,
			num_heads: 16,
			num_kv_heads: 2,
			head_dim: 128,
			rms_eps: 1e-5,
			rope_theta: 10000,
			max_pos: 32768,
			rope_orig_max_pos: 32768,
			rope_short_factor: [...floats(get(main, 'rope_factors_short.weight'))],
			rope_long_factor: [...floats(get(main, 'rope_factors_long.weight'))],
			residual_layers: 4,
			residual_no_rope: true,
		};
		const cfg = {
			sample_rate: 48000,
			patch_size: 4,
			feat_dim: 64,
			max_length: 2048,
			fsq_dim: 512,
			fsq_scale: 9,
			backbone: b,
			encoder: local,
			flow: local,
			vocoder_rates: [8, 6, 5, 2, 2, 2],
		};
		const m = new AcousticModel(gpu, ops, cfg, new Uint8Array((b.vocab_size + 77) * 1152));
		m.embeddings.set(get(main, 'token_embd.weight').bytes);
		const l = new Loader(gpu, audio);
		const p = (key: string, bias = true) => l.linear(['a.gen.' + key], bias);
		m.base = await new Loader(gpu, main).stack('', b, 14, progress);
		m.residual = await l.stack('a.gen.res.', b, 4, progress);
		m.encoder = await l.stack('a.gen.enc.', local, 12, progress);
		m.decoder = await l.stack('a.gen.code.', local, 12, progress);
		m.enc = { inProj: p('enc.in_proj'), special: l.f32('a.gen.enc.special_token') };
		m.est = {
			inProj: p('dit.in_proj'),
			condProj: p('dit.cond_proj'),
			outProj: p('dit.out_proj'),
			t1: p('dit.time_mlp.0'),
			t2: p('dit.time_mlp.1'),
		};
		m.fsqIn = p('fsq.in');
		m.fsqOut = p('fsq.out');
		m.encToLm = p('enc_to_lm');
		m.lmToDit = p('lm_to_dit');
		m.resToDit = p('res_to_dit');
		m.fusion = p('fusion');
		m.stopProj = p('stop_proj');
		m.stopHead = p('stop_head', false);
		const lm = ropeTables(
			b.head_dim,
			b.rope_theta,
			b.max_pos,
			b.rope_orig_max_pos,
			b.rope_short_factor,
			b.rope_long_factor,
			cfg.max_length,
		);
		m.lmRope = { cos: gpu.upload(lm.cos, 'lm_cos'), sin: gpu.upload(lm.sin, 'lm_sin') };
		const loc = ropeTables(
			cfg.flow.head_dim,
			b.rope_theta,
			b.max_pos,
			b.rope_orig_max_pos,
			b.rope_short_factor,
			b.rope_long_factor,
			64,
		);
		m.localRope = { cos: gpu.upload(loc.cos, 'loc_cos'), sin: gpu.upload(loc.sin, 'loc_sin') };

		return m;
	}
	replaceRows(rows: Uint8Array) {
		const off = this.cfg.backbone.vocab_size * 1152;
		this.embeddings.fill(0, off);
		this.embeddings.set(rows, off);
	}
	embed(ids: number[]) {
		return embed(ids, this.embeddings);
	}

	scratch(st: Stack, M: number, scoreSlots: number): StackScratch {
		const g = this.gpu;
		const qkvDim = (st.heads + 2 * st.kvh) * 128;
		return {
			hn: g.f32(M * st.hidden, 'hn'),
			qkv: g.f32(M * qkvDim, 'qkv'),
			attn: g.f32(M * st.heads * 128, 'attn'),
			scores: g.f32(scoreSlots, 'scores'),
			gu: g.f32(M * 2 * st.inter, 'gu'),
			act: g.f32(M * st.inter, 'act'),
		};
	}

	/**
	 * Record a transformer stack on the residual stream x (M = B * L rows, updated in place);
	 * the final norm of the first `normRows` rows goes to `out`.
	 */
	recordStack(
		prog: Program,
		st: Stack,
		x: View,
		out: View,
		sc: StackScratch,
		a: {
			B: number;
			L: number;
			rope: Rope | null;
			ropePos: Pos;
			causal: boolean;
			past: number;
			normRows?: number;
			wordScores?: GPUBuffer;
			kv?: { caches: { k: GPUBuffer; v: GPUBuffer }[]; len: number; pos: Pos; S: number };
		},
	): void {
		const ops = this.ops;
		const M = a.B * a.L;
		const H = st.heads;
		const qDim = H * 128;
		const qkvDim = qDim + 2 * st.kvh * 128;
		const hn = view(sc.hn, st.hidden);
		const qkv = view(sc.qkv, qkvDim);
		const attn = view(sc.attn, qDim);
		for (let li = 0; li < st.layers.length; li++) {
			const ly = st.layers[li];
			ops.rmsnorm(prog, x, ly.ln1, hn, M, st.hidden, st.eps);
			ops.linear(prog, hn, ly.qkv, qkv, M, { label: 'qkv' });
			if (a.rope) ops.rope(prog, qkv, M, a.L, H + st.kvh, a.rope, a.ropePos);
			if (a.kv) {
				const cache = a.kv.caches[li];
				ops.kvWrite(prog, qkv, a.B, a.L, qDim, st.kvh, cache, a.kv.len, a.kv.pos);
				ops.attention(prog, {
					qkv,
					out: attn,
					scores: sc.scores,
					B: a.B,
					L: a.L,
					H,
					kvh: st.kvh,
					S: a.kv.S,
					causal: a.causal,
					past: a.past,
					usePos: a.kv.pos === 'buf',
					cache: { ...cache, len: a.kv.len },
				});
				// Save the final query for four calibrated base-LM heads before scratch reuse.
				if (a.wordScores) {
					const { S, len } = a.kv;
					const capture = (head: number, slot: number) =>
						ops.copy(
							prog,
							view(sc.scores, 0, ((head + 1) * a.L - 1) * S),
							view(a.wordScores!, 0, slot * len),
							1,
							S,
						);
					if (li === 10) capture(6, 0);
					if (li === 11) capture(4, 1);
					if (li === 12) {
						capture(0, 2);
						capture(14, 3);
					}
				}
			} else {
				ops.attention(prog, {
					qkv,
					out: attn,
					scores: sc.scores,
					B: a.B,
					L: a.L,
					H,
					kvh: st.kvh,
					S: a.L,
					causal: a.causal,
					past: 0,
					usePos: false,
				});
			}
			ops.linear(prog, attn, ly.o, x, M, { acc: true, label: 'o_proj' });
			ops.rmsnorm(prog, x, ly.ln2, hn, M, st.hidden, st.eps);
			ops.linear(prog, hn, ly.gu, view(sc.gu, 2 * st.inter), M, { label: 'gate_up' });
			ops.siluMul(prog, sc.gu, sc.act, M, st.inter);
			ops.linear(prog, view(sc.act, st.inter), ly.down, x, M, { acc: true, label: 'down' });
		}
		ops.rmsnorm(prog, x, st.norm, out, a.normRows ?? M, st.hidden, st.eps);
	}
}

/**
 * Everything one utterance needs on the GPU for a given KV-cache length and step count:
 * caches, per-patch state, and the recorded per-patch program. Reused across utterances
 * with the same (cacheLen, steps).
 */
export class Generator {
	readonly m: AcousticModel;
	readonly cacheLen: number;
	readonly steps: number | 'fast';
	readonly batchSize: number;
	readonly maxPatches: number;
	readonly baseCaches: { k: GPUBuffer; v: GPUBuffer }[];
	readonly resCaches: { k: GPUBuffer; v: GPUBuffer }[];
	readonly lmH: GPUBuffer;
	readonly resH: GPUBuffer;
	readonly x: GPUBuffer;
	readonly prefixCond: GPUBuffer;
	readonly patches: GPUBuffer;
	readonly noise: GPUBuffer;
	readonly stopFlags: GPUBuffer;
	readonly wordScores: GPUBuffer;
	readonly tEmbs: GPUBuffer;
	readonly schedule: ReturnType<typeof guidanceSchedule>;
	/** Stop flag + all flow steps for one patch; leaves the patch in x, patches[i], prefix_cond. */
	readonly flowProgram: Program;
	/** AR step: encode x, advance both LMs, update lm_h / res_h. */
	readonly arProgram: Program;
	private arena: UniformArena;
	private ownedBufs: GPUBuffer[] = [];
	private tablesReady = false;

	constructor(
		m: AcousticModel,
		cacheLen: number,
		steps: number | 'fast',
		scheduleName: ScheduleName = 'cosine125_180',
		batchSize = 1,
	) {
		const g = m.gpu;
		const c = m.cfg;
		const b = c.backbone;
		const B = Math.max(1, Math.min(4, Math.floor(batchSize)));
		this.m = m;
		this.cacheLen = cacheLen;
		this.steps = steps;
		this.batchSize = B;
		this.maxPatches = Math.min(4096, cacheLen);
		this.arena = new UniformArena(g);
		const track = (buf: GPUBuffer) => {
			this.ownedBufs.push(buf);
			return buf;
		};
		try {
			const kvElems = B * b.num_kv_heads * cacheLen * 128;
			const mk = (n: number, label: string) =>
				Array.from({ length: n }, (_, i) => ({
					k: track(g.f32(kvElems, `${label}k${i}`)),
					v: track(g.f32(kvElems, `${label}v${i}`)),
				}));
			this.baseCaches = mk(b.num_layers, 'base');
			this.resCaches = mk(b.residual_layers, 'res');
			const H = b.hidden_size;
			const P = c.patch_size * c.feat_dim;
			this.lmH = track(g.f32(B * H, 'lm_h'));
			this.resH = track(g.f32(B * H, 'res_h'));
			this.x = track(g.f32(B * P, 'x'));
			this.prefixCond = track(g.f32(B * P, 'prefix_cond'));
			this.patches = track(g.f32(this.maxPatches * B * P, 'patches'));
			this.noise = track(g.f32(this.maxPatches * B * P, 'noise'));
			this.stopFlags = track(g.f32(this.maxPatches * B, 'stop'));
			this.wordScores = track(g.f32(4 * cacheLen, 'word_scores'));
			this.schedule = guidanceSchedule(steps === 'fast' ? 16 : steps, scheduleName);
			this.tEmbs = track(g.f32(this.schedule.w.length * c.flow.hidden_size, 't_embs'));
			[this.flowProgram, this.arProgram] = m.ops.withArena(this.arena, () => this.recordPatch(track));
		} catch (e) {
			this.destroy();
			throw e;
		}
	}

	destroy(): void {
		for (const b of this.ownedBufs) this.m.gpu.release(b);
		this.ownedBufs = [];
		this.arena.destroy();
	}

	/** Time-embedding table (time_mlp(sin_emb(t_j)) + delta_time_mlp(sin_emb(0))). */
	async buildTables(): Promise<void> {
		if (this.tablesReady) return;
		const m = this.m;
		const g = m.gpu;
		const D = m.cfg.flow.hidden_size;
		const n = this.schedule.w.length;
		const sin = new Float32Array(n * D);
		for (let j = 0; j < n; j++) sin.set(sinEmb(D, this.schedule.t[j]), j * D);

		const sinBuf = g.upload(sin, 'sin_emb');
		const h = g.f32(n * D, 'temb_h');

		const arena = new UniformArena(g);
		const prog = new Program();
		const ops = m.ops;
		ops.withArena(arena, () => {
			ops.linear(prog, view(sinBuf, D), m.est.t1, view(h, D), n, { act: 'silu' });
			ops.linear(prog, view(h, D), m.est.t2, view(this.tEmbs, D), n);
		});
		try {
			await prog.run(g);
		} finally {
			g.release(sinBuf);
			g.release(h);

			arena.destroy();
		}
		this.tablesReady = true;
	}

	private recordPatch(track: (b: GPUBuffer) => GPUBuffer): [Program, Program] {
		const m = this.m;
		const ops = m.ops;
		const g = m.gpu;
		const c = m.cfg;
		const b = c.backbone;
		const B = this.batchSize;
		const H = b.hidden_size;
		const D = c.flow.hidden_size;
		const F = c.feat_dim;
		const P = c.patch_size; // rows of a patch
		let prog = new Program();
		const trackScratch = (sc: StackScratch) => {
			for (const buf of Object.values(sc)) track(buf);
			return sc;
		};

		// ---- 1. stop flag from the lm_h that conditions this patch ----
		const stopTmp = track(g.f32(B * H, 'stop_tmp'));
		const logits = track(g.f32(Math.max(4, B * 2), 'stop_logits'));
		ops.linear(prog, view(this.lmH, H), m.stopProj, view(stopTmp, H), B, {
			act: 'silu',
			label: 'stop_proj',
		});
		ops.linear(prog, view(stopTmp, H), m.stopHead, view(logits, 2), B, { label: 'stop_head' });
		ops.stop(prog, logits, this.stopFlags, B);

		// ---- 2. flow matching: 11 tokens per sequence, B cond + B uncond ----
		const SEQ = 2 + 1 + P + P; // mu(2), t, cond(4), x(4)
		const ctx = track(g.f32(2 * B * SEQ * D, 'flow_ctx'));
		const seq = track(g.f32(2 * B * SEQ * D, 'flow_seq'));
		const normed = track(g.f32(2 * B * SEQ * D, 'flow_norm'));
		const vel = track(g.f32(2 * B * SEQ * F, 'vel'));
		const condTmp = track(g.f32(B * P * D, 'cond_tmp'));
		const inTmp = track(g.f32(B * P * D, 'in_tmp'));
		const fsc = trackScratch(m.scratch(m.decoder, 2 * B * SEQ, 2 * B * m.decoder.heads * SEQ * SEQ));
		const ctxV = view(ctx, D);
		ops.linear(prog, view(this.lmH, H), m.lmToDit, { buf: ctx, stride: SEQ * D, off: 0 }, B, {
			label: 'lm_to_dit',
		});
		ops.linear(prog, view(this.resH, H), m.resToDit, { buf: ctx, stride: SEQ * D, off: D }, B, {
			label: 'res_to_dit',
		});
		ops.linear(prog, view(this.prefixCond, F), m.est.condProj, view(condTmp, D), B * P, {
			label: 'cond_proj',
		});
		ops.copy(
			prog,
			{ buf: condTmp, stride: P * D, off: 0 },
			{ buf: ctx, stride: SEQ * D, off: 3 * D },
			B,
			P * D,
		);
		ops.copy(
			prog,
			{ buf: condTmp, stride: P * D, off: 0 },
			{ buf: ctx, stride: SEQ * D, off: (B * SEQ + 3) * D },
			B,
			P * D,
		);
		ops.copy(prog, view(this.noise, 0), view(this.x, 0), 1, B * P * F, { sm: B * P * F });

		const seqV = view(seq, D);
		const { w, dts, zero } = this.schedule;
		const plan = this.steps === 'fast' ? fastPlan : undefined;
		const history = plan && track(g.f32(B * HISTORY_ROWS * P * F, 'flow_history'));
		for (let j = zero; j < w.length; j++) {
			const row = plan?.get(j);
			if (plan && !row) continue;
			ops.copy(prog, ctxV, seqV, 2 * B * SEQ, D);
			ops.copy(
				prog,
				{ buf: this.tEmbs, stride: 0, off: j * D },
				{ buf: seq, stride: SEQ * D, off: 2 * D },
				2 * B,
				D,
			);
			ops.linear(prog, view(this.x, F), m.est.inProj, view(inTmp, D), B * P, { label: 'flow_in' });
			ops.copy(
				prog,
				{ buf: inTmp, stride: P * D, off: 0 },
				{ buf: seq, stride: SEQ * D, off: (3 + P) * D },
				B,
				P * D,
			);
			ops.copy(
				prog,
				{ buf: inTmp, stride: P * D, off: 0 },
				{ buf: seq, stride: SEQ * D, off: (B * SEQ + 3 + P) * D },
				B,
				P * D,
			);
			m.recordStack(prog, m.decoder, seqV, view(normed, D), fsc, {
				B: 2 * B,
				L: SEQ,
				rope: m.localRope,
				ropePos: 0,
				causal: false,
				past: 0,
			});
			ops.linear(prog, view(normed, D), m.est.outProj, view(vel, F), 2 * B * SEQ, { label: 'flow_out' });
			if (row && history) recordFast(ops, prog, vel, this.x, history, row, B, SEQ);
			else ops.guidance(prog, vel, this.x, 3 + P, B * SEQ + 3 + P, w[j], dts[j], B, SEQ);
		}
		ops.copy(prog, view(this.x, 0), view(this.patches, 0), 1, B * P * F, { dm: B * P * F });
		ops.copy(prog, view(this.x, 0), view(this.prefixCond, 0), 1, B * P * F);
		const flowProg = prog;
		prog = new Program();

		// ---- 3. AR step: encode the patch, advance base LM, FSQ, fuse, advance residual LM ----
		const E = c.encoder.hidden_size;
		const encSeq = track(g.f32(B * (P + 1) * E, 'enc_seq'));
		const encInTmp = track(g.f32(B * P * E, 'enc_in_tmp'));
		const encNorm = track(g.f32(B * (P + 1) * E, 'enc_norm'));
		const esc = trackScratch(m.scratch(m.encoder, B * (P + 1), B * m.encoder.heads * (P + 1) * (P + 1)));
		ops.copy(prog, view(m.enc.special, 0), { buf: encSeq, stride: (P + 1) * E, off: 0 }, B, E);
		ops.linear(prog, view(this.x, F), m.enc.inProj, view(encInTmp, E), B * P, { label: 'enc_in' });
		ops.copy(
			prog,
			{ buf: encInTmp, stride: P * E, off: 0 },
			{ buf: encSeq, stride: (P + 1) * E, off: E },
			B,
			P * E,
		);
		m.recordStack(prog, m.encoder, view(encSeq, E), view(encNorm, E), esc, {
			B,
			L: P + 1,
			rope: m.localRope,
			ropePos: 0,
			causal: false,
			past: 0,
			normRows: B === 1 ? 1 : B * (P + 1),
		});
		const cat = track(g.f32(B * 2 * H, 'cat'));
		ops.linear(
			prog,
			{ buf: encNorm, stride: (P + 1) * E, off: 0 },
			m.encToLm,
			cols(view(cat, 2 * H), H),
			B,
			{ label: 'enc_to_lm' },
		);

		const bx = track(g.f32(B * H, 'bx'));
		const bnorm = track(g.f32(B * H, 'bnorm'));
		const bsc = trackScratch(m.scratch(m.base, B, B * m.base.heads * this.cacheLen));
		ops.copy(prog, cols(view(cat, 2 * H), H), view(bx, H), B, H);
		m.recordStack(prog, m.base, view(bx, H), view(bnorm, H), bsc, {
			B,
			L: 1,
			rope: m.lmRope,
			ropePos: 'buf',
			causal: false,
			past: 0,
			wordScores: this.wordScores,
			kv: { caches: this.baseCaches, len: this.cacheLen, pos: 'buf', S: this.cacheLen },
		});
		const fsqTmp = track(g.f32(B * c.fsq_dim, 'fsq'));
		ops.linear(prog, view(bnorm, H), m.fsqIn, view(fsqTmp, c.fsq_dim), B, {
			act: 'fsq',
			fsqScale: c.fsq_scale,
			label: 'fsq_in',
		});
		ops.linear(prog, view(fsqTmp, c.fsq_dim), m.fsqOut, view(this.lmH, H), B, { label: 'fsq_out' });
		ops.copy(prog, view(this.lmH, H), view(cat, 2 * H), B, H);

		const rx = track(g.f32(B * H, 'rx'));
		const resRope = b.residual_no_rope ? null : m.lmRope;
		ops.linear(prog, view(cat, 2 * H), m.fusion, view(rx, H), B, { label: 'fusion' });
		m.recordStack(prog, m.residual, view(rx, H), view(this.resH, H), bsc, {
			B,
			L: 1,
			rope: resRope,
			ropePos: resRope ? 'buf' : 0,
			causal: false,
			past: 0,
			kv: { caches: this.resCaches, len: this.cacheLen, pos: 'buf', S: this.cacheLen },
		});
		return [flowProg, prog];
	}

	/**
	 * Prefill for a line: virtual tokens + text through both LMs. Leaves lm_h/res_h and the
	 * caches ready for patch 0. Returns the (normed) outputs for inspection.
	 */
	async prefill(
		textIds: number[],
		patchRows = 0,
	): Promise<{ encOut: GPUBuffer; resOut: GPUBuffer; L: number }> {
		const m = this.m;
		const g = m.gpu;
		const ops = m.ops;
		const b = m.cfg.backbone;
		const H = b.hidden_size;

		const L = textIds.length;
		const ref = 0;
		if (ref + L + 1 > this.cacheLen) throw new Error('text too long for the KV cache');

		const kvh = b.num_kv_heads;
		const emb = m.embed(textIds);
		const encOut = g.f32(L * 2 * H, 'enc_out'); // [L, 2H]: enc_out | zeros (fusion input)
		const resOut = g.f32(L * H, 'res_out');
		try {
			// Chunk long prompts so attention scores stay well below maxStorageBufferBindingSize.
			const maxStorage = g.device.limits.maxStorageBufferBindingSize;
			const maxChunk = Math.max(
				1,
				Math.min(256, Math.floor((maxStorage * 0.75) / (m.base.heads * (ref + L) * 4))),
			);
			if (patchRows && (patchRows + 2 > L || patchRows + 1 > maxChunk))
				throw Error('The speaker prompt does not fit the device.');
			const resRope = b.residual_no_rope ? null : m.lmRope;

			for (let off = 0; off < L; off += maxChunk) {
				const c = Math.min(maxChunk, L - off);
				const pos = ref + off;
				const S = pos + c;
				const px = g.upload(emb.subarray(off * H, (off + c) * H), 'prefill_x');
				const resIn = g.f32(c * H, 'res_in');
				const sc = m.scratch(m.base, c, m.base.heads * c * S);
				const arena = new UniformArena(g);
				const prog = new Program();
				const encChunk = rows(view(encOut, 2 * H), off);
				const resChunk = rows(view(resOut, H), off);
				ops.withArena(arena, () => {
					// Keep the patch inputs before recordStack overwrites them. The
					// two prompt boundaries and all text retain an all-zero second half.
					const patches = off === 0 ? patchRows : 0;
					if (patches) ops.copy(prog, rows(view(px, H), 1), cols(rows(encChunk, 1), H), patches, H);
					m.recordStack(prog, m.base, view(px, H), encChunk, sc, {
						B: 1,
						L: c,
						rope: m.lmRope,
						ropePos: pos,
						causal: true,
						past: pos,
						wordScores: off + c === L ? this.wordScores : undefined,
						kv: { caches: this.baseCaches, len: this.cacheLen, pos, S },
					});
					if (patches) {
						// The base stack has released its scratch. Quantize only the
						// speaker rows and place F(h) next to their saved audio vectors.
						const q = view(sc.hn, m.cfg.fsq_dim);
						ops.linear(prog, rows(encChunk, 1), m.fsqIn, q, patches, {
							act: 'fsq',
							fsqScale: m.cfg.fsq_scale,
						});
						ops.linear(prog, q, m.fsqOut, rows(encChunk, 1), patches);
					}
					ops.linear(prog, encChunk, m.fusion, view(resIn, H), c, { label: 'fusion' });
					m.recordStack(prog, m.residual, view(resIn, H), resChunk, sc, {
						B: 1,
						L: c,
						rope: resRope,
						ropePos: resRope ? pos : 0,
						causal: true,
						past: pos,
						kv: { caches: this.resCaches, len: this.cacheLen, pos, S },
					});
					if (off + c === L) {
						ops.copy(
							prog,
							{ buf: encOut, stride: 0, off: (L - 1) * 2 * H },
							view(this.lmH, H),
							this.batchSize,
							H,
						);
						ops.copy(
							prog,
							{ buf: resOut, stride: 0, off: (L - 1) * H },
							view(this.resH, H),
							this.batchSize,
							H,
						);
					}
				});
				try {
					await prog.run(g);
				} finally {
					for (const buf of Object.values(sc)) g.release(buf);
					g.release(px);
					g.release(resIn);
					arena.destroy();
				}
			}
			if (this.batchSize > 1) {
				// Replicate batch slot 0's prefix KV into slots 1..batchSize-1 via a staging slice
				// (WebGPU forbids copyBufferToBuffer with identical source and destination buffers).
				const sliceBytes = kvh * this.cacheLen * 128 * 4;
				const tmp = g.buffer(sliceBytes, 'kv_bcast');
				try {
					const enc = g.device.createCommandEncoder();
					for (const caches of [this.baseCaches, this.resCaches]) {
						for (const cch of caches) {
							for (const buf of [cch.k, cch.v]) {
								enc.copyBufferToBuffer(buf, 0, tmp, 0, sliceBytes);
								for (let bi = 1; bi < this.batchSize; bi++) {
									enc.copyBufferToBuffer(tmp, 0, buf, bi * sliceBytes, sliceBytes);
								}
							}
						}
					}
					g.device.queue.submit([enc.finish()]);
					await g.device.queue.onSubmittedWorkDone();
				} finally {
					g.release(tmp);
				}
			}
			// prefix_cond starts as zeros.
			g.write(this.prefixCond, 0, new Float32Array(this.batchSize * m.cfg.patch_size * m.cfg.feat_dim));
			return { encOut, resOut, L };
		} catch (e) {
			g.release(encOut);
			g.release(resOut);
			throw e;
		}
	}

	setNoise(noise: Float32Array): void {
		this.m.gpu.write(this.noise, 0, noise);
	}
}
