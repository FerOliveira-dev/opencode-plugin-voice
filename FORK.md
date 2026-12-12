# Differences from the original project

This fork is based on [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice), originally authored by NakamuraIA.

## What this fork changes

- Uses Libra as its only text-to-speech engine, with an offline resident worker on Apple Silicon (MLX) and experimental Ubuntu/Linux NVIDIA (CUDA).
- Streams incremental PCM from a single synthesis request, with cancellation and pause/resume.
- Provides eight Libra voices and controls for style, language, pace, seed, temperature and utterance gap.
- Adds Portuguese speech normalization for numbers, dates, money, units, abbreviations, versions, HTTP, operators, developer terms and acronyms.
- Uses one shared FIFO for manual and automatic reading across open sessions, with dictation hold.
- Adds a native header toggle for automatic reading and a configurable shortcut.
- Adds plugin volume control from 0 to 100 percent.
- Integrates local Whisper and recoverable long dictation with audio checkpoints.
