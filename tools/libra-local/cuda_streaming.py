"""Incremental adapter for the pinned upstream TorchBackend frame/codec APIs."""
import numpy as np
import torch
from libra_tts.torch_backend import _rms, _decode_step
from libra_tts.prompt import build_prompt
from libra_tts.api import end_run_on
from libra_tts.frontend import language_runs


@torch.inference_mode()
def generate_frames(backend, prompt, seed, cap, sampling, emit):
    talker, device, dtype = backend.talker, backend.device, backend.dtype
    length = len(prompt)
    cap = min(cap, backend.cfg.max_frames)
    size = ((length + cap + 1 + 255) // 256) * 256
    state = backend._frame_state(1, size, sampling)
    tensor = lambda value: torch.from_numpy(np.asarray(value)).to(device)
    text_ids, codec_ids = tensor(prompt.text_ids[None]), tensor(prompt.codec_ids[None])
    x = backend.text_embed(text_ids) * tensor(prompt.text_mask[None])[..., None].to(dtype)
    x = x + backend.codec_emb(codec_ids) * tensor(prompt.codec_mask[None])[..., None].to(dtype)
    mask = torch.tril(torch.ones(length, length, dtype=torch.bool, device=device))[None, None]

    def prefill(index, key, value):
        state.K[index][:, :, :length] = key
        state.V[index][:, :, :length] = value
        return key, value

    # Reused frame caches contain previous utterances; clear the unused tail too.
    for key, value in zip(state.K, state.V):
        key.zero_()
        value.zero_()
    rotary = talker.rope(torch.arange(length, device=device)[None])
    for index in range(len(talker.layers)):
        x = talker.layer(index, x, rotary, prefill, mask)
    state.h.copy_(_rms(x, talker.norm, talker.eps)[:, -1])
    state.seen.zero_()
    state.seed.fill_(seed & 0xFFFFFFFF)
    pending = []
    for frame in range(cap):
        state.frame.fill_(frame)
        state.pos.fill_(length + frame)
        if state.graph is not None:
            state.graph.replay()
        else:
            backend._step(state, sampling)
        if bool(state.eos[0].item()):
            break
        pending.append(state.codes[0].cpu().numpy().astype(np.int16).copy())
        if len(pending) == backend.decoder.CHUNK:
            emit(np.stack(pending))
            pending = []
    if pending:
        emit(np.stack(pending))


@torch.inference_mode()
def stream_audio(model, text, voice, style, emit, lang="pt", pace=None, seed=0, sampling=None, gap=0.3):
    instruction = model.cfg.style_text(style, pace)
    style_ids = model.tok.encode_style(instruction) if instruction else None
    runs = language_runs(text) if lang == "auto" else [(lang, text)]
    utterances = [(language, utterance) for language, content in runs for utterance in model.front.utterances(content, language)]
    previous_tf32 = torch.backends.cudnn.allow_tf32
    torch.backends.cudnn.allow_tf32 = False
    try:
        for index, (language, utterance) in enumerate(utterances):
            if index and gap:
                emit(np.zeros(int(gap * model.sample_rate), np.float32))
            prompt = build_prompt(model.cfg, model.front.encode(utterance, language), voice, language, style_ids)
            estimate = len(utterance) / model.cfg.language(language)["chars_per_second"] * model.cfg.frame_rate
            cap = min(model.cfg.max_frames, int(estimate * 2.5) + 75)
            decoder = model.backend.decoder
            state, position, delivered, parts = decoder.initial_state(), 0, 0, []

            def decode(codes):
                nonlocal state, position, delivered
                tensor = torch.from_numpy(np.clip(codes.astype(np.int64), 0, None)[None]).to(model.backend.device)
                audio, state = _decode_step(decoder.params, state, tensor, *decoder.aux(position, len(codes)), decoder.c)
                position += len(codes)
                parts.append(audio[0].float().cpu().numpy())
                trimmed = end_run_on(np.concatenate(parts), estimate, model.sample_rate, model.cfg.frame_rate)
                frame_size = int(round(model.sample_rate / model.cfg.frame_rate))
                count = len(trimmed) // frame_size
                voiced = np.nonzero(np.square(trimmed[:count * frame_size].reshape(count, frame_size).astype(np.float64)).mean(1) > 1e-5)[0]
                safe = (int(voiced[-1]) + 1) * frame_size if len(voiced) else 0
                if safe > delivered:
                    emit(trimmed[delivered:safe])
                    delivered = safe

            generate_frames(model.backend, prompt, (seed * 1000003 + 7919 * index) & 0x7FFFFFFF, cap, sampling or model.cfg.sampling, decode)
            if not parts:
                raise ValueError("O Libra não gerou áudio")
            audio = end_run_on(np.concatenate(parts), estimate, model.sample_rate, model.cfg.frame_rate)
            if len(audio) > delivered:
                emit(audio[delivered:])
    finally:
        torch.backends.cudnn.allow_tf32 = previous_tf32
