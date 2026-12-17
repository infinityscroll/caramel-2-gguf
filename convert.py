#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["gguf==0.19.0", "numpy==2.2.6", "safetensors==0.8.0", "ml-dtypes==0.7.0"]
# ///
"""Convert Cloudy's Caramel-2 safetensors to an unmodified llama.cpp TTS pair.

The GGUF conventions, layer mappings and folding formulas follow
ggml-org/llama.cpp conversion/{minicpm,voxcpm,drama3}.py (see LICENSE.ggml).
This converter reads the distilled checkpoint directly using NumPy.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import gguf as g
import ml_dtypes  # noqa: F401 — register bfloat16 for safetensors.numpy
import numpy as np
from safetensors import safe_open

Q = g.GGMLQuantizationType
T = g.TokenType
D = "feat_decoder.estimator."
LM_NAMES = {
    "input_layernorm": "attn_norm",
    "self_attn.q_proj": "attn_q",
    "self_attn.k_proj": "attn_k",
    "self_attn.v_proj": "attn_v",
    "self_attn.o_proj": "attn_output",
    "post_attention_layernorm": "ffn_norm",
    "mlp.gate_proj": "ffn_gate",
    "mlp.up_proj": "ffn_up",
    "mlp.down_proj": "ffn_down",
}
LOCAL_NAMES = {
    **LM_NAMES,
    "input_layernorm": "ln1",
    "self_attn.o_proj": "attn_out",
    "post_attention_layernorm": "ln2",
}
PROJECTIONS = {
    "fsq_layer.in_proj": "fsq.in",
    "fsq_layer.out_proj": "fsq.out",
    "enc_to_lm_proj": "enc_to_lm",
    "lm_to_dit_proj": "lm_to_dit",
    "res_to_dit_proj": "res_to_dit",
    "fusion_concat_proj": "fusion",
    "stop_proj": "stop_proj",
    "stop_head": "stop_head",
    "feat_encoder.in_proj": "enc.in_proj",
    D + "in_proj": "dit.in_proj",
    D + "cond_proj": "dit.cond_proj",
    D + "out_proj": "dit.out_proj",
    D + "time_mlp.linear_1": "dit.time_mlp.0",
    D + "time_mlp.linear_2": "dit.time_mlp.1",
}
STACKS = {
    "base_lm.": ("", LM_NAMES),
    "residual_lm.": ("a.gen.res.", LM_NAMES),
    "feat_encoder.encoder.": ("a.gen.enc.", LOCAL_NAMES),
    D + "decoder.": ("a.gen.code.", LOCAL_NAMES),
}


def tokenizer_metadata(w, data, size):
    """Reconstruct merge priority in llama.cpp's SentencePiece-style tokenizer."""
    model = data["model"]
    if model["type"] != "BPE" or not model["byte_fallback"]:
        raise ValueError("Expected Caramel's byte-fallback tokenizer")
    vocab = model["vocab"]
    tokens = [f"[PAD{i}]" for i in range(size)]
    scores = [-1e9] * size
    types = [T.UNUSED] * size
    for s, i in vocab.items():
        tokens[i] = s
        types[i] = T.BYTE if re.fullmatch(r"<0x[\dA-Fa-f]{2}>", s) else T.NORMAL
    for rank, pair in enumerate(model["merges"]):
        i = vocab["".join(pair.split(" ") if isinstance(pair, str) else pair)]
        scores[i] = max(scores[i], -float(rank))
    for token in data["added_tokens"]:
        i = token["id"]
        tokens[i] = token["content"]
        types[i] = T.CONTROL if token["special"] else T.USER_DEFINED
    # The mtmd pipeline finds audio tokens by their parent spelling and type.
    # Keep every embedding at its original ID, even for the two renamed controls.
    expected = ["<|audio_start|>", "<|audio_end|>", "<|ref_audio_start|>", "<|ref_audio_end|>"]
    if tokens[101:105] != expected or tokens[0:3] != ["<unk>", "<s>", "</s>"]:
        raise ValueError("Unexpected Caramel control token IDs")
    tokens[103:105] = ["<|audio_prompt_start|>", "<|audio_prompt_end|>"]
    types[101:105] = [T.CONTROL] * 4
    # These slots retain legacy tool labels in tokenizer.json. Cloudy's Python
    # tokenizer intercepts the three literal pause markers before doing BPE.
    # USER_DEFINED keeps them active when mtmd tokenizes with parse_special=false.
    for i, ms in enumerate((200, 500, 900), 73442):
        tokens[i], types[i] = f"<p:{ms}>", T.USER_DEFINED
    types[0] = T.UNKNOWN
    w.add_tokenizer_model("llama")
    w.add_tokenizer_pre("default")
    w.add_token_list(tokens)
    w.add_token_scores(scores)
    w.add_token_types(types)
    w.add_unk_token_id(0)
    w.add_bos_token_id(1)
    w.add_eos_token_id(2)


def backbone_metadata(w, b):
    w.add_context_length(b["max_pos"])
    w.add_embedding_length(b["hidden_size"])
    w.add_feed_forward_length(b["intermediate_size"])
    w.add_block_count(b["num_layers"])
    w.add_head_count(b["num_heads"])
    w.add_head_count_kv(b["num_kv_heads"])
    w.add_key_length(b["head_dim"])
    w.add_value_length(b["head_dim"])
    w.add_layer_norm_rms_eps(b["rms_eps"])
    w.add_rope_dimension_count(b["head_dim"])
    w.add_rope_freq_base(float(b["rope_theta"]))
    w.add_rope_scaling_type(g.RopeScalingType.LONGROPE)
    w.add_rope_scaling_orig_ctx_len(b["rope_orig_max_pos"])
    w.add_rope_scaling_factor(1.0)
    # MiniCPM would otherwise enable muP, changing all hidden states.
    w.add_embedding_scale(1.0)
    w.add_residual_scale(1.0)
    w.add_logit_scale(1.0)


def audio_metadata(w, b, flow):
    # Write the generation keys directly. This also works with the gguf 0.19
    # wheel on PyPI, which predates the generator-specific convenience methods.
    w.add_bool("clip.has_gen_audio_encoder", True)
    w.add_string("clip.gen.audio.projector_type", "voxcpm2_gen")
    w.add_uint32("clip.gen.audio.projection_dim", b["hidden_size"])
    w.add_uint32("clip.gen.audio.embedding_length", flow["hidden_size"])
    w.add_uint32("clip.gen.audio.feed_forward_length", flow["intermediate_size"])
    w.add_uint32("clip.gen.audio.block_count", flow["num_layers"])
    w.add_uint32("clip.gen.audio.attention.head_count", flow["num_heads"])
    w.add_uint32("clip.gen.audio.attention.head_count_kv", b["num_kv_heads"])
    w.add_float32("clip.gen.audio.attention.layer_norm_epsilon", b["rms_eps"])
    w.add_clip_has_audio_encoder(True)
    w.add_clip_audio_projector_type("voxcpm2_spkenc")
    w.add_audio_projection_dim(b["hidden_size"])
    w.add_audio_num_mel_bins(1)
    w.add_audio_block_count(0)
    w.add_audio_embedding_length(128)
    w.add_audio_feed_forward_length(128)
    w.add_audio_head_count(1)
    w.add_audio_attention_layernorm_eps(b["rms_eps"])


def rotary_order(x, heads):
    """Move split RoPE halves into pairs for MiniCPM's interleaved rotation."""
    return x.reshape(heads, 2, x.shape[0] // (2 * heads), -1).swapaxes(1, 2).reshape(x.shape)


def zero_time(read):
    """Fold the dt=0 branch into the active time projection."""
    linear = D + "delta_time_mlp.linear_"
    w = read(linear + "1.weight")
    emb = np.zeros(w.shape[1], dtype=np.float32)
    emb[emb.size // 2 :] = 1  # sin(0) and cos(0)
    # Explicit reduction avoids platform-specific BLAS reduction order.
    z = np.sum(w * emb, axis=1) + read(linear + "1.bias")
    h = z / (1 + np.exp(-z))
    return np.sum(read(linear + "2.weight") * h, axis=1) + read(linear + "2.bias")


def network(sd, b, audio):
    def read(name):
        return sd.get_tensor(name).astype(np.float32, copy=False)

    for name in sorted(sd.keys()):
        if name.startswith("base_lm.") == audio or name.startswith(D + "delta_time_mlp."):
            continue
        x = read(name)
        if name == "base_lm.embed_tokens.weight":
            yield "token_embd.weight", x
            continue
        if name == "feat_encoder.special_token":
            yield "a.gen.enc.special_token", x.ravel()
            continue
        for src, (dst, names) in STACKS.items():
            if not name.startswith(src):
                continue
            key = name[len(src) :]
            if key == "norm.weight":
                yield dst + ("output_norm.weight" if names is LM_NAMES else "post_ln.weight"), x
                break
            layer, role = key.removeprefix("layers.").removesuffix(".weight").split(".", 1)
            target = names[role]
            if not audio and target in {"attn_q", "attn_k"}:
                x = rotary_order(x, b["num_heads" if target == "attn_q" else "num_kv_heads"])
            yield f"{dst}blk.{int(layer)}.{target}.weight", x
            break
        else:
            if name == D + "time_mlp.linear_2.bias":
                x = x + zero_time(read)
            key, suffix = name.rsplit(".", 1)
            yield f"a.gen.{PROJECTIONS[key]}.{suffix}", x
    if audio:
        yield "a.gen.rope_factors", np.array(b["rope_short_factor"], np.float32)
    else:
        for side in ("long", "short"):
            yield f"rope_factors_{side}.weight", np.array(b[f"rope_{side}_factor"], np.float32)


def codec(sd, sample_rate):
    """Unpack the speech encoder and decoder from the original AudioVAE."""
    read = sd.get_tensor

    def conv(src, dst):
        v = read(src + ".weight_v")
        norm = np.sqrt(np.sum(v * v, axis=tuple(range(1, v.ndim)), keepdims=True))
        if not np.all(norm > 0):
            raise ValueError(f"Invalid norm at {src}")
        yield dst + ".weight", v * (read(src + ".weight_g") / norm)
        yield dst + ".bias", read(src + ".bias")

    def snake(src, dst):
        alpha = read(src + ".alpha").ravel()
        yield dst + ".alpha", alpha
        yield dst + ".beta", 1 / (alpha + 1e-9)

    def residual(src, dst, offset):
        for j in range(3):
            unit = f"{src}.{offset + j}.block"
            out = f"{dst}.res.{j}"
            yield from snake(unit + ".0", out + ".snake1")
            yield from conv(unit + ".1", out + ".conv1")
            yield from snake(unit + ".2", out + ".snake2")
            yield from conv(unit + ".3", out + ".conv2")

    yield from conv("encoder.block.0", "a.vae.enc.conv_in")
    for i in range(4):
        src = f"encoder.block.{i + 1}.block"
        dst = f"a.vae.enc.blk.{i}"
        yield from residual(src, dst, 0)
        yield from snake(src + ".3", dst + ".snake")
        yield from conv(src + ".4", dst + ".down")
    yield from conv("encoder.fc_mu", "a.vae.enc.fc_mu")

    idx = np.searchsorted(read("decoder.sr_bin_boundaries"), sample_rate)
    yield from conv("decoder.model.0", "a.gen.vae.conv_in_dw")
    yield from conv("decoder.model.1", "a.gen.vae.conv_in")
    for i in range(6):
        src = f"decoder.model.{i + 2}.block"
        dst = f"a.gen.vae.blk.{i}"
        for param in ("scale", "bias"):
            data = read(f"decoder.sr_cond_model.{i + 2}.{param}_embed.weight")
            yield f"{dst}.sr_{param}", data[idx]
        yield from snake(src + ".0", dst + ".snake")
        yield from conv(src + ".1", dst + ".up")
        yield from residual(src, dst, 2)
    yield from snake("decoder.model.8", "a.gen.vae.post_snake")
    yield from conv("decoder.model.9", "a.gen.vae.conv_out")


def fit_q4(x):
    """Fit per-block scales with three refinement steps, keeping the Q4_0 layout."""
    blocks = x.reshape(-1, 32)
    packed = np.empty((len(blocks), 18), dtype=np.uint8)
    for start in range(0, len(blocks), 32768):
        b = blocks[start : start + 32768]
        imax = np.abs(b).argmax(axis=1, keepdims=True)
        scale = np.take_along_axis(b, imax, axis=1) / -8
        # With fixed codes, least squares gives d = <w, q> / <q, q>.
        for _ in range(3):
            codes = np.clip(np.rint(b / np.where(scale == 0, 1, scale)), -8, 7)
            scale = np.sum(b * codes, axis=1, keepdims=True) / np.maximum(
                1, np.sum(codes * codes, axis=1, keepdims=True)
            )
        d = scale.astype("<f2")
        codes = np.clip(np.rint(b / np.where(d == 0, 1, d).astype("f4")) + 8, 0, 15).astype("u1")
        out = packed[start : start + len(b)]
        out[:, :2] = d.view("u1")
        out[:, 2:] = codes[:, :16] | (codes[:, 16:] << 4)
    return packed.reshape(x.shape[0], -1)


def add(w, name, x, precision):
    if x.ndim < 2:
        precision = Q.F32
    elif precision == Q.Q4_0 and (
        name.endswith((".attn_k.weight", ".attn_v.weight"))
        or (name.startswith("a.gen.") and ".blk." not in name)
    ):
        precision = Q.Q8_0
    x = np.ascontiguousarray(x, dtype=np.float32)
    if not np.isfinite(x).all():
        raise ValueError(f"Non-finite source coefficients in {name}")
    data = fit_q4(x) if precision == Q.Q4_0 else g.quants.quantize(x, precision)
    w.add_tensor(name, data, raw_dtype=precision)


def convert(src, path, config, audio, precision, vae):
    b = config["backbone"]
    tmp = path.with_suffix(".gguf.partial")
    print("Converting", path)
    w = g.GGUFWriter(tmp, "clip" if audio else "minicpm", use_temp_file=True)
    try:
        w.add_type(g.GGUFType.MMPROJ if audio else g.GGUFType.MODEL)
        w.add_name("Caramel-2" + (" Audio" if audio else ""))
        w.add_author("Cloudy")
        w.add_description(
            "Caramel-2. Copyright 2026 Cloudy Softwares Inc. (https://cloudy.so). "
            "Distilled from VoxCPM2 by OpenBMB. Independent conversion for llama.cpp "
            "with a VoxCPM2 AudioVAE and Caramel pause controls. See NOTICE and LICENSE."
        )
        w.add_license("apache-2.0")
        w.add_source_url("https://huggingface.co/naklecha/caramel-2")
        w.add_quantization_version(g.GGML_QUANT_VERSION)
        w.add_file_type(g.LlamaFileType["MOSTLY_" + precision.name])
        if audio:
            audio_metadata(w, b, config["flow"])
        else:
            backbone_metadata(w, b)
            tok = json.loads((src / "tokenizer.json").read_text(encoding="utf-8"))
            tokenizer_metadata(w, tok, b["vocab_size"])
        with safe_open(src / "model.safetensors", framework="np") as sd:
            for name, x in network(sd, b, audio):
                add(w, name, x, precision)
        if audio:
            with safe_open(src / "audiovae.safetensors", framework="np") as sd:
                for name, x in codec(sd, config["sample_rate"]):
                    # The encoder multiplies its weights on the right (F32).
                    q = vae if name.endswith(".up.weight") else Q.F32
                    add(w, name, x, q)
        w.write_header_to_file()
        w.write_kv_data_to_file()
        w.write_tensors_to_file()
    finally:
        w.close()
    tmp.replace(path)
    print(f"{path}  {path.stat().st_size:,} bytes")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("source", type=Path)
    ap.add_argument("output", type=Path)
    ap.add_argument("--type", choices=["F16", "Q8_0", "Q5_0", "Q4_0"], default="Q4_0")
    ap.add_argument("--vae", choices=["F32", "F16"], default="F16")
    ap.add_argument("--only", choices=["backbone", "audio"])
    args = ap.parse_args()
    config = json.loads((args.source / "config.json").read_text(encoding="utf-8"))
    b = config["backbone"]
    if (
        config["model"] != "caramel-2"
        or config["sample_rate"] != 48000
        or config["feat_dim"] != 64
        or config["patch_size"] != 4
        or config["encoder"] != config["flow"]
        or not b["residual_no_rope"]
        or b["residual_layers"] != 4
        or b["num_layers"] != 14
        or config["vocoder_rates"] != [8, 6, 5, 2, 2, 2]
    ):
        raise ValueError("Unsupported architecture, expected Cloudy's 14+4 layer Caramel-2")
    args.output.mkdir(exist_ok=True, parents=True)
    targets = {False: f"caramel-2-{args.type}.gguf", True: f"mmproj-caramel-2-{args.type}.gguf"}
    if any(
        (args.output / f).exists()
        for audio, f in targets.items()
        if not args.only or (args.only == "audio") == audio
    ):
        ap.error("A model already exists at the destination. Choose a new directory.")
    for audio in (False, True):
        if args.only and (args.only == "audio") != audio:
            continue
        filename = targets[audio]
        convert(args.source, args.output / filename, config, audio, Q[args.type], Q[args.vae])


if __name__ == "__main__":
    main()
