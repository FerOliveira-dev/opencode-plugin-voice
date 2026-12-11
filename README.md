# OpenCode Voice — Libra TTS fork

Modified fork of [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice). Original author: NakamuraIA. The MIT license is preserved.

Offline Libra TTS with incremental playback, eight voices, styles, Portuguese normalization, shared reading queue, volume control and a configurable automatic-reading shortcut. Dictation supports local Whisper, OpenRouter, Groq and a configurable OpenAI-compatible transcription server.

**Libra is the only text-to-speech engine. No organization-specific integration, credentials or model weights are included.**

See [FORK.md](FORK.md) for installation, local model requirements, features, privacy and tests. Guided setup targets Apple Silicon Macs (MLX) and Ubuntu/Linux with NVIDIA GPUs (CUDA). Linux/CUDA integration is experimental and still requires validation on real NVIDIA hardware. Python 3.11–3.13 and upstream model assets are required.

```sh
npm install
npm run typecheck
npm test
npm run build
```

Python installer and CUDA streaming tests require NumPy. OpenCode Desktop 2.x is required; the GUI API is experimental.
