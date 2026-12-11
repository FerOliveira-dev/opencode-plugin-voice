"""Incremental MLX generation using the original prompts, sampling and codec state."""
import numpy as np
import mlx.core as mx
from libra_tts.prompt import build_prompt
from libra_tts.mlx_backend import _top_k, _gumbel_argmax
from libra_tts.api import end_run_on
from libra_tts.frontend import language_runs


def generate_frames(backend, prompt, seed, max_frames, sampling, emit):
    T, n = backend.talker, 1
    P = np.array([len(prompt)])
    Pm = int(P.max())
    cap = np.minimum(np.array([max_frames]), backend.cfg.max_frames)
    S = int(((int((P + cap).max()) + 1 + 63) // 64) * 64)
    dt = mx.bfloat16
    Kc = [mx.zeros((n, T.n_kv, S, T.hd), dtype=dt) for _ in T.layers]
    Vc = [mx.zeros((n, T.n_kv, S, T.hd), dtype=dt) for _ in T.layers]
    ti, ci = prompt.text_ids[None], prompt.codec_ids[None]
    tm, cm = prompt.text_mask[None], prompt.codec_mask[None]
    x = backend.text_embed(mx.array(ti)) * mx.array(tm)[..., None].astype(dt) + backend.codec_emb(mx.array(ci)) * mx.array(cm)[..., None].astype(dt)
    mask = mx.array(np.tril(np.ones((Pm, Pm), bool))[None, None])
    ks, vs = [None] * len(T.layers), [None] * len(T.layers)

    def kv_pre(i, k, v):
        ks[i], vs[i] = k, v
        return k, v

    for i in range(len(T.layers)):
        x = T.layer(i, x, 0, kv_pre, mask)
    h_last = mx.fast.rms_norm(x, T.norm, T.eps)[mx.arange(n), mx.array(P - 1)]
    for i in range(len(T.layers)):
        Kc[i][:, :, :Pm, :] = ks[i]
        Vc[i][:, :, :Pm, :] = vs[i]
    seen = mx.zeros((n, backend.cfg.talker["vocab"]), dtype=mx.bool_)
    lens, frame = P.astype(np.int32).copy(), np.zeros(n, np.int32)
    seed_arr = mx.array(np.array([seed & 0xFFFFFFFF], np.uint32))
    predict, rp = backend.predictor_fn(sampling.sub_temperature, sampling.sub_top_k), sampling.repetition_penalty
    pending = []
    while frame[0] < cap[0]:
        fr = mx.array(frame)
        lg = backend.codec_head(h_last).astype(mx.float32)
        if rp != 1.0:
            lg = mx.where(seen, mx.where(lg < 0, lg * rp, lg / rp), lg)
        lg = mx.where((fr < sampling.min_new_frames)[:, None] & backend.eos_col[None, :], -mx.inf, lg)
        lg = _top_k(mx.where(backend.suppress[None, :], -mx.inf, lg) / sampling.temperature, sampling.top_k)
        c0 = _gumbel_argmax(lg, seed_arr, fr, 0)
        is_eos = c0 == backend.eos
        c0 = mx.where(is_eos, 0, c0)
        codes = predict(h_last, c0, seed_arr, fr)
        seen = mx.put_along_axis(seen, c0[:, None].astype(mx.int32), mx.array(True), axis=1)
        pos = mx.array(lens)
        e = backend.codec_emb(codes[:, 0])
        for g in range(backend.cfg.num_groups - 1):
            e = e + backend.pred_emb[g](codes[:, g + 1])
        x = (e + backend.pad_embed)[:, None]
        S_used = int(min(S, ((int(lens.max()) + 1 + 63) // 64) * 64))
        mask = (mx.arange(S_used)[None, :] <= pos[:, None])[:, None, None, :]
        idx = mx.broadcast_to(pos[:, None, None, None], (n, T.n_kv, 1, T.hd))

        def kv_step(i, k, v):
            Kc[i] = mx.put_along_axis(Kc[i], idx, k, axis=2)
            Vc[i] = mx.put_along_axis(Vc[i], idx, v, axis=2)
            return Kc[i][:, :, :S_used], Vc[i][:, :, :S_used]

        for i in range(len(T.layers)):
            x = T.layer(i, x, pos, kv_step, mask)
        h_last = mx.fast.rms_norm(x[:, 0], T.norm, T.eps)
        mx.eval(codes, is_eos, h_last, seen, Kc, Vc)
        if np.array(is_eos)[0]:
            break
        pending.append(np.array(codes).astype(np.int16)[0])
        frame[0] += 1
        lens += 1
        if len(pending) == backend.decoder.CHUNK:
            emit(np.stack(pending))
            pending = []
    if pending:
        emit(np.stack(pending))


def stream_audio(model, text, voice, style, emit, lang="pt", pace=None, seed=0, sampling=None, gap=0.3):
    instruction = model.cfg.style_text(style, pace)
    style_ids = model.tok.encode_style(instruction) if instruction else None
    runs = language_runs(text) if lang == "auto" else [(lang, text)]
    utterances = [(language, utterance) for language, content in runs for utterance in model.front.utterances(content, language)]
    for index, (language, utterance) in enumerate(utterances):
        if index:
            if gap:
                emit(np.zeros(int(gap * model.sample_rate), np.float32))
        prompt = build_prompt(model.cfg, model.front.encode(utterance, language), voice, language, style_ids)
        estimate = len(utterance) / model.cfg.language(language)["chars_per_second"] * model.cfg.frame_rate
        cap = min(model.cfg.max_frames, int(estimate * 2.5) + 75)
        decoder = model.backend.decoder
        state, position = decoder.initial_state(), 0
        audio_parts, delivered = [], 0

        def decode(codes):
            nonlocal state, position, delivered
            y, state = decoder._step(decoder.params, state, mx.array(codes[None]), *decoder.aux(position, len(codes)))
            mx.eval(y, state)
            position += len(codes)
            audio_parts.append(np.asarray(y[0]))
            audio = np.concatenate(audio_parts)
            trimmed = end_run_on(audio, estimate, model.sample_rate, model.cfg.frame_rate)
            # Hold only trailing quiet samples: future speech may resume, or the
            # original end_run_on rule may discard a long silent tail.
            frame_size = int(round(model.sample_rate / model.cfg.frame_rate))
            frames = len(trimmed) // frame_size
            loud = np.square(trimmed[:frames * frame_size].reshape(frames, frame_size).astype(np.float64)).mean(1) > 1e-5
            voiced = np.nonzero(loud)[0]
            safe = (int(voiced[-1]) + 1) * frame_size if len(voiced) else 0
            if safe > delivered:
                emit(trimmed[delivered:safe])
                delivered = safe

        generate_frames(model.backend, prompt, (seed * 1000003 + 7919 * index) & 0x7FFFFFFF, cap, sampling or model.cfg.sampling, decode)
        if not audio_parts:
            raise ValueError("O Libra não gerou áudio")
        audio = end_run_on(np.concatenate(audio_parts), estimate, model.sample_rate, model.cfg.frame_rate)
        if len(audio) > delivered:
            emit(audio[delivered:])
