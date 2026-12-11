# Voice fork: local playback and dictation

This is a modified fork of [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice), originally authored by NakamuraIA. The original MIT license and copyright notice are preserved in `LICENSE`.

## Changes in this fork

- Resident offline Libra TTS worker on Apple Silicon (MLX), shared across locations.
- Incremental PCM playback from one synthesis request, with cancellation and pause/resume.
- Eight Libra voices, styles, language, pace, seed, temperature and utterance gap.
- Portuguese speech-only normalization of numbers, units, acronyms and developer vocabulary.
- Shared FIFO for manual and automatic reading across open sessions, with dictation hold.
- Native header toggle for automatic reading and configurable shortcut (Ctrl + Shift + A by default).
- Plugin volume from 0 to 100 percent.
- Local Whisper integration and recoverable long dictation with audio checkpoints.

The public fork offers only Libra for text-to-speech. It does not contain organization-specific transcription adapters, credentials, model weights, recorded audio or personal configuration.

## Installation

### Guided preparation (initial implementation)

Settings → Voice now offers **Preparar modelos locais**. First check the installation, explicitly authorize downloads, then prepare Libra or Whisper. Use the refresh button to see progress. Installing the plugin itself never runs the installer.

This initial preparation supports macOS Apple Silicon with Python 3.11+ and Apple command-line developer tools. It creates an isolated Libra environment, retrieves a fixed upstream source revision, downloads/reuses upstream assets and tests a short synthesis. Whisper preparation obtains whisper.cpp v1.9.6, installs CMake in an isolated build environment, compiles a private `whisper-server`, downloads the Q5 model and verifies its SHA-256 against official metadata. It does not install Homebrew or run sudo. Existing inconsistent Whisper files are preserved and reported rather than overwritten.

The same explicit installer can be invoked manually from the checkout:

```sh
python3 tools/local-setup/install.py libra --confirm
python3 tools/local-setup/install.py whisper --confirm
```

For a non-destructive clean-install test, pass `--destination /path/to/isolated-directory`. The plugin continues using its normal runtime directory until explicitly configured otherwise. The private Whisper server is stored at `whisper-cpp/bin/whisper-server` under the runtime directory.

The setup status reports file availability, not a guarantee of successful transcription. Dependency/download failures can be retried. A complete fresh-machine installation still needs validation; automated tests currently cover consent, completed-file reuse and preservation of inconsistent files without actual large downloads.

Use OpenCode Desktop 2.x. The package uses the experimental GUI API (`@opencode/plugin` 2.2.6). Install this repository/branch using your OpenCode plugin installer, or install dependencies in a permanent checkout and add that directory to your OpenCode `plugins` configuration. Do not replace unrelated configuration.

The GUI bundle is checked in under `dist/`. To rebuild:

```sh
npm install
npm run typecheck
npm test
npm run build
```

Model runtimes must be installed separately; selecting a local engine without its assets reports an error, not an online fallback. Do not copy an existing virtual environment between computers.

### Libra runtime layout

The current worker requires macOS with Apple Silicon and a Python environment containing MLX, NumPy, num2words and the dependencies of the upstream Libra frontend. It loads the upstream Python source and model assets from:

```text
~/.local/share/opencode/voice-models/
  libra-tts/.venv/bin/python
  libra-tts/source/libra_tts/
  libra-tts/model/config.json
  libra-tts/model/tokenizer.json
  libra-tts/model/model.safetensors
  libra-tts/model/codec.safetensors
  libra-tts/model/frontend/
```

Obtain the runtime source from [ekambrar100/Libra-TTS](https://github.com/ekambrar100/Libra-TTS) and assets from [Ekam/Libra-TTS](https://huggingface.co/Ekam/Libra-TTS). Follow their installation instructions and review their licenses separately. These assets are not redistributed here. Windows/Linux Libra backends are not integrated in this fork.

Portuguese (`pt`) keeps speech normalization enabled. Other languages and automatic detection do not apply Portuguese phonetic hints. Pace requires a style. Normalization never edits the written response. The generated audio remains dependent on the model; pronunciation hints do not guarantee a Brazilian accent.

### Privacy and providers

Libra runs offline after installation. OpenRouter, Groq and configured OpenAI-compatible transcription endpoints can send audio to external services. Choose local Whisper if that is not appropriate. Configure your own credentials; none are included. Dictation checkpoints are stored locally by the plugin.

## Tests

JavaScript tests include worker transport, PCM playback, automatic reading, dictation reliability, FIFO behavior and settings. Python normalization tests require NumPy and num2words:

```sh
python -m unittest discover -s tests -p '*numbers_test.py'
```

## Licensing

Plugin code is distributed under the original MIT license. Third-party runtimes, dependencies and model weights keep their own licenses. Do not assume the plugin license applies to those assets.
