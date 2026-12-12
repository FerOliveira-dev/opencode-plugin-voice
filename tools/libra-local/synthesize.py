import argparse
import contextlib
import io
import json
import sys
import time
import wave
import math
import platform
from dataclasses import replace
from pathlib import Path

import numpy as np

from leveler import ENABLED as LEVEL_ENABLED, Leveler, level_audio


def prepare_text(chunks):
    return " ".join(chunk for chunk in chunks if any(c.isalnum() for c in chunk))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--engine", choices=["libra"], required=True)
    args = parser.parse_args()
    sys.path.insert(0, str(args.model.parent / "source"))
    from libra_tts import LibraTTS
    backend = "cuda" if platform.system() == "Linux" else "mlx"
    if backend == "cuda":
        import torch
        if not torch.cuda.is_available():
            raise ValueError("CUDA indisponível. Confira GPU NVIDIA, driver e PyTorch CUDA.")
        device = str(torch.cuda.get_device_name(0))
    else:
        import mlx.core as mx
        device = str(mx.default_device())

    output = sys.stdout.buffer
    with contextlib.redirect_stdout(sys.stderr):
        model = LibraTTS(model=str(args.model), backend=backend, batch_size=1, compile=False)
    if model.cfg.voices["nina"]["gender"] != "female":
        raise ValueError("Preset Nina não encontrado")
    with contextlib.redirect_stdout(sys.stderr):
        model.synthesize("Olá.", voice="nina", lang="pt", seed=0)
    print("VOICE_DIAGNOSTIC:" + json.dumps({"backend": model.backend_name, "device": device}), file=sys.stderr, flush=True)
    timings = {}

    def measured(name, operation):
        def run(*arguments, **keywords):
            started = time.perf_counter()
            result = operation(*arguments, **keywords)
            timings[name] = timings.get(name, 0) + time.perf_counter() - started
            return result
        return run

    model.backend.generate = measured("generate_seconds", model.backend.generate)
    model.backend.decode = measured("decode_seconds", model.backend.decode)
    for line in sys.stdin:
        request = json.loads(line)
        chunks = request["chunks"]
        voice = request.get("voice") or "nina"
        if voice not in model.cfg.voices:
            raise ValueError("Voz Libra inválida")
        style = request.get("style") or None
        lang = request.get("lang", "pt")
        if lang != "auto" and lang not in model.cfg.languages:
            raise ValueError("Idioma Libra inválido")
        pace = request.get("pace") or None
        try:
            model.cfg.style_text(style, pace)
        except ValueError as error:
            raise ValueError("Modo de voz inválido") from error
        seed = request.get("seed", 0)
        temperature = request.get("temperature", model.cfg.sampling.temperature)
        gap = request.get("gap", 0.3)
        if type(seed) is not int or not 0 <= seed <= 2147483647:
            raise ValueError("Seed Libra inválido")
        if type(temperature) not in (int, float) or not math.isfinite(temperature) or not 0.05 <= temperature <= 2:
            raise ValueError("Temperatura Libra inválida")
        if type(gap) not in (int, float) or not math.isfinite(gap) or not 0 <= gap <= 10:
            raise ValueError("Intervalo Libra inválido")
        sampling = replace(model.cfg.sampling, temperature=temperature)
        text = prepare_text(chunks)
        if not text and not request.get("warm"):
            raise ValueError("Não há texto para ler")
        timings.clear()
        started = time.perf_counter()
        if request.get("stream"):
            if backend == "cuda":
                from cuda_streaming import stream_audio
            else:
                from streaming import stream_audio
            streamed_bytes = 0

            leveler = Leveler(model.sample_rate) if LEVEL_ENABLED else None

            def write_audio(audio):
                nonlocal streamed_bytes
                if not audio.size:
                    return  # um frame vazio seria lido pelo plugin como fim do stream
                pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
                streamed_bytes += len(pcm)
                if streamed_bytes > 128 * 1024 * 1024:
                    raise ValueError("Stream acima do limite")
                output.write(len(pcm).to_bytes(4, "little"))
                output.write(pcm)
                output.flush()

            def emit(audio):
                if not np.isfinite(audio).all():
                    raise ValueError("Áudio inválido")
                write_audio(leveler.push(audio) if leveler else np.asarray(audio))

            with contextlib.redirect_stdout(sys.stderr):
                stream_audio(model, text, voice, style, emit, lang=lang, pace=pace, seed=seed, sampling=sampling, gap=gap)
                if leveler:
                    write_audio(leveler.flush())
            output.write(b"\x00" * 4)
            output.flush()
            continue
        with contextlib.redirect_stdout(sys.stderr):
            audio = np.zeros(1) if request.get("warm") else np.asarray(model.synthesize(text, voice=voice, lang=lang, style=style, pace=pace, seed=seed, sampling=sampling, gap=gap)).reshape(-1)
        if LEVEL_ENABLED and not request.get("warm") and audio.size and np.isfinite(audio).all():
            audio = level_audio(audio, model.sample_rate)
        if not request.get("warm"):
            print("VOICE_DIAGNOSTIC:" + json.dumps({"characters": len(text), "device": device, "total_seconds": time.perf_counter() - started, "audio_seconds": audio.size / model.sample_rate, **timings}), file=sys.stderr, flush=True)
        if not audio.size or not np.isfinite(audio).all() or audio.nbytes > 128 * 1024 * 1024:
            raise ValueError("Áudio inválido ou acima do limite")
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav:
            wav.setparams((1, 2, model.sample_rate, 0, "NONE", "not compressed"))
            wav.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
        data = buffer.getvalue()
        output.write(len(data).to_bytes(4, "little"))
        output.write(data)
        output.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        detail = str(error) if isinstance(error, (ValueError, ImportError)) else type(error).__name__
        print("VOICE_ERROR: Não foi possível gerar áudio com Libra TTS: " + detail, file=sys.stderr)
        sys.exit(1)
