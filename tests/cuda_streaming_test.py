"""Adapter contract tests with synthetic tensors; never claim real CUDA inference."""
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np


class Tensor:
    def __init__(self, data):
        self.data = np.asarray(data)

    def to(self, *args): return self
    def cpu(self): return self
    def float(self): return self
    def numpy(self): return self.data
    def item(self): return self.data.item()
    def zero_(self): self.data.fill(0)
    def fill_(self, value): self.data.fill(value)
    def copy_(self, value): self.data[...] = value.data
    def __getitem__(self, key): return Tensor(self.data[key])
    def __mul__(self, other): return Tensor(self.data * other.data)
    def __add__(self, other): return Tensor(self.data + other.data)


def adapter():
    torch = types.ModuleType("torch")
    torch.inference_mode = lambda: lambda function: function
    torch.from_numpy = Tensor
    torch.ones = lambda *shape, **kw: Tensor(np.ones(shape, bool))
    torch.tril = lambda tensor: Tensor(np.tril(tensor.data))
    torch.arange = lambda size, **kw: Tensor(np.arange(size))
    torch.bool = bool
    torch.backends = types.SimpleNamespace(cudnn=types.SimpleNamespace(allow_tf32=True))
    backend = types.ModuleType("libra_tts.torch_backend")
    backend._rms = lambda value, *args: value
    backend._decode_step = lambda params, state, codes, *args: (Tensor(np.ones((1, len(codes.data[0]) * 2), np.float32)), state + 1)
    prompt = types.ModuleType("libra_tts.prompt")
    prompt.build_prompt = lambda *args: "synthetic"
    api = types.ModuleType("libra_tts.api")
    api.end_run_on = lambda audio, *args: audio
    frontend = types.ModuleType("libra_tts.frontend")
    frontend.language_runs = lambda text: [("pt", text)]
    modules = {"torch": torch, "libra_tts": types.ModuleType("libra_tts"), "libra_tts.torch_backend": backend, "libra_tts.prompt": prompt, "libra_tts.api": api, "libra_tts.frontend": frontend}
    spec = importlib.util.spec_from_file_location("cuda_adapter", Path(__file__).parent.parent / "tools/libra-local/cuda_streaming.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, modules):
        spec.loader.exec_module(module)
    return module


class CudaStreamingTest(unittest.TestCase):
    def test_frame_chunks_emit_before_completion_and_exclude_eos(self):
        module = adapter()
        state = types.SimpleNamespace(K=[Tensor(np.ones((1, 1, 256, 1)))], V=[Tensor(np.ones((1, 1, 256, 1)))], h=Tensor(np.zeros((1, 1))), seen=Tensor(np.ones((1, 2))), seed=Tensor([0]), frame=Tensor([0]), pos=Tensor([0]), codes=Tensor(np.zeros((1, 2))), eos=Tensor([False]), graph=None)
        talker = types.SimpleNamespace(layers=[], norm=None, eps=0, rope=lambda value: None)
        steps = []

        def step(current, sampling):
            index = int(current.frame.item())
            steps.append(index)
            current.codes.fill_(index)
            current.eos.fill_(index == 9)

        backend = types.SimpleNamespace(talker=talker, device="synthetic", dtype=None, cfg=types.SimpleNamespace(max_frames=20), decoder=types.SimpleNamespace(CHUNK=8), _frame_state=lambda *args: state, text_embed=lambda value: Tensor(np.zeros((1, 2, 1))), codec_emb=lambda value: Tensor(np.zeros((1, 2, 1))), _step=step)
        prompt = types.SimpleNamespace(text_ids=np.zeros(2, np.int64), codec_ids=np.zeros(2, np.int64), text_mask=np.ones(2, bool), codec_mask=np.zeros(2, bool))
        prompt_type = type("Prompt", (), {"__len__": lambda self: 2})
        actual_prompt = prompt_type()
        actual_prompt.__dict__.update(prompt.__dict__)
        emissions = []
        module.generate_frames(backend, actual_prompt, 123, 20, None, lambda codes: emissions.append((len(steps), codes.copy())))
        self.assertEqual([len(codes) for _, codes in emissions], [8, 1])
        self.assertEqual(emissions[0][0], 8)
        np.testing.assert_array_equal(np.concatenate([codes for _, codes in emissions])[:, 0], np.arange(9))
        self.assertEqual(state.seed.item(), 123)
        self.assertFalse(state.K[0].data.any())

    def test_incremental_codec_state_and_tf32_restoration(self):
        module = adapter()
        states = []
        decoder = types.SimpleNamespace(initial_state=lambda: 0, params=None, c=None, aux=lambda position, size: ())
        original = module._decode_step

        def decode(params, state, codes, *args):
            states.append(state)
            return original(params, state, codes, *args)

        cfg = types.SimpleNamespace(style_text=lambda *args: None, language=lambda lang: {"chars_per_second": 10}, frame_rate=2, max_frames=100, sampling="sampling")
        model = types.SimpleNamespace(cfg=cfg, tok=None, sample_rate=4, front=types.SimpleNamespace(utterances=lambda text, lang: [text], encode=lambda *args: []), backend=types.SimpleNamespace(decoder=decoder, device="synthetic"))
        chunks = []
        def frames(backend, prompt, seed, cap, sampling, emit):
            emit(np.zeros((8, 2), np.int16))
            emit(np.zeros((2, 2), np.int16))
        with patch.object(module, "generate_frames", side_effect=frames), patch.object(module, "_decode_step", side_effect=decode):
            module.stream_audio(model, "Teste", "nina", None, chunks.append)
        self.assertEqual(states, [0, 1])
        self.assertEqual([len(chunk) for chunk in chunks], [16, 4])
        self.assertTrue(module.torch.backends.cudnn.allow_tf32)

    def test_tf32_restored_on_generation_failure(self):
        module = adapter()
        cfg = types.SimpleNamespace(style_text=lambda *args: None, language=lambda lang: {"chars_per_second": 10}, frame_rate=2, max_frames=100, sampling="sampling")
        decoder = types.SimpleNamespace(initial_state=lambda: 0)
        model = types.SimpleNamespace(cfg=cfg, tok=None, sample_rate=4, front=types.SimpleNamespace(utterances=lambda text, lang: [text], encode=lambda *args: []), backend=types.SimpleNamespace(decoder=decoder))
        with patch.object(module, "generate_frames", side_effect=RuntimeError("synthetic failure")), self.assertRaisesRegex(RuntimeError, "synthetic failure"):
            module.stream_audio(model, "Teste", "nina", None, lambda audio: None)
        self.assertTrue(module.torch.backends.cudnn.allow_tf32)
