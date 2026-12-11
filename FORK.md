# Voice fork: local playback and dictation

This is a modified fork of [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice), originally authored by NakamuraIA. The original MIT license and copyright notice are preserved in `LICENSE`.

## Changes in this fork

- Resident offline Libra TTS worker on Apple Silicon (MLX) and experimental Ubuntu/Linux NVIDIA (CUDA), shared across locations.
- Incremental PCM playback from one synthesis request, with cancellation and pause/resume.
- Eight Libra voices, styles, language, pace, seed, temperature and utterance gap.
- Portuguese speech normalization of numbers, dates, money and abbreviations through `tts-normalize`, plus a small manual layer for units, durations, versions, HTTP, operators, developer terms and acronyms. Markdown tables and code blocks are omitted.
- Shared FIFO for manual and automatic reading across open sessions, with dictation hold.
- Native header toggle for automatic reading and configurable shortcut (Ctrl + Shift + A by default).
- Plugin volume from 0 to 100 percent.
- Local Whisper integration and recoverable long dictation with audio checkpoints.

The public fork offers only Libra for text-to-speech. The plugin checkout does not embed model weights; those are distributed separately as versioned release assets. The fork contains no organization-specific transcription adapters, credentials, recorded audio or personal configuration.

## Installation

### Command-line setup

Install the plugin and prepare everything with one terminal command. The script asks OpenCode to download the plugin, finds that installed package in OpenCode's cache, then runs setup from those project files:

```sh
curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh
```

It installs pinned Node.js and Python runtimes locally without sudo, then prepares Libra and Whisper in sequence, validates both, and prints detailed progress. To install only the language runtimes, pipe the same script to `sh -s -- --bootstrap-only`. It is safe to rerun: completed files are checksum-verified and reused, and partial model downloads can resume. Settings → Voice reports whether the required files are present. Model files and the checksum manifest are fetched from the versioned [GitHub Release](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1), not from Hugging Face. GitHub asset downloads redirect to `release-assets.githubusercontent.com`; this host still needs to be tested on the destination network.

The installer supports macOS Apple Silicon and Ubuntu/Linux x64 with NVIDIA/CUDA. Setup installs Node.js 22 and Python 3.12 under the user's local data directory. It preflights both components, creates an isolated Libra environment, retrieves fixed Libra source revisions, downloads/reuses model assets from the pinned GitHub Release manifest and tests synthesis. Whisper downloads the OpenWhispr 0.0.12 prebuilt server (Linux CUDA or Mac Metal), verifies its pinned SHA-256, extracts only explicitly allowed files, preserves licenses, and tests model loading and offline inference before atomically selecting it in `runtime.json`. No CMake, C/C++ compilation or CUDA Toolkit is required for Whisper. Git remains necessary for Libra. Linux ARM64 has no supported prebuilt runtime and stops before model downloads; there is no source-build or CPU fallback. Setup does not install Homebrew, system packages or drivers, and never runs sudo. Existing inconsistent files are preserved and reported rather than overwritten.

On Ubuntu, the NVIDIA driver must already work (`nvidia-smi`). Libra installs PyTorch 2.9.1 with CUDA 12.8 wheels inside its own environment and checks `torch.cuda.is_available()` before downloading model weights. OpenWhispr bundles CUDA 12.9 runtime/cuBLAS libraries alongside the server using `$ORIGIN`; it still requires a compatible NVIDIA driver and system C/C++/OpenMP runtime libraries. Its smoke test checks CUDA backend use and inference, rejecting CPU fallback. Reserve several additional GB for PyTorch/CUDA and download caches. The Libra CUDA streaming adapter uses the pinned upstream frame generator and incremental codec state; torch.compile is disabled while CUDA graph replay remains enabled by upstream.

Workers are protected by a process watchdog on macOS and Linux, tracking the service and recognized OpenCode desktop ancestors. They remain separate child processes. The prebuilt Linux CUDA runtime and the plugin's actual transport were tested on an RTX 4070; other hardware/distributions and the Mac prebuilt runtime still require end-to-end testing.

For development, use the same one-command bootstrap. To bypass runtime bootstrapping and invoke only the Python model installer from a checkout:

```sh
python3 tools/voice-setup-cli/install.py all --confirm
```

For a non-destructive clean-install test, pass `--destination /path/to/isolated-directory`. The plugin continues using its normal runtime directory. The prebuilt server and its libraries are stored at `whisper-cpp/runtimes/openwhispr-0.0.12-<platform>/`, selected by `whisper-cpp/runtime.json`. Existing `whisper-cpp/bin/whisper-server` binaries and source/build environments are not deleted or overwritten; without a manifest the plugin retains the legacy Unix-socket transport.

The Settings status reports file availability, not a guarantee of successful transcription. Dependency/download failures can be retried. The GitHub asset redirect host must be tested on the destination network; a complete fresh-machine installation still needs validation. Automated tests cover command help, all-component preflight ordering, platform/backend selection, CUDA prerequisite failures, mocked CUDA streaming, completed-file reuse and preservation of inconsistent files without actual large downloads or NVIDIA execution.

Use OpenCode Desktop 2.x. The package uses the experimental GUI API (`@opencode/plugin` 2.2.6). Install this repository/branch using your OpenCode plugin installer, or install dependencies in a permanent checkout and add that directory to your OpenCode `plugins` configuration. Do not replace unrelated configuration.

The GUI bundle is checked in under `dist/`. To rebuild:

```sh
npm install
npm run typecheck
npm test
npm run build:dist
```

Model runtimes must be installed separately; selecting a local engine without its assets reports an error, not an online fallback. Do not copy an existing virtual environment between computers.

### Libra runtime layout

The worker selects MLX on macOS Apple Silicon or CUDA on Linux. Its Python environment needs the selected backend, NumPy and the dependencies of the upstream Libra frontend. It loads the upstream Python source and model assets from:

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

Obtain the runtime source from [ekambrar100/Libra-TTS](https://github.com/ekambrar100/Libra-TTS) at the pinned revision in the installer. Model assets are mirrored in the [versioned GitHub Release](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1); its `manifest.json` pins upstream revisions, file sizes and SHA-256 checksums. The manifest itself is pinned by SHA-256 in the installer. Upstream assets and source code keep their own licenses; see the release credits and license files. Windows and CPU-only Linux are not supported by this installer.

The plugin normalizes prose before sending it to Libra: Markdown is parsed by `marked` and its tables/code blocks are omitted, then `tts-normalize` writes numbers, dates, money and abbreviations as words in the selected language. For PT-BR, `src/speech-rules.ts` adds what the library does not cover: storage units, durations, versions, `HTTP`/`HTTPS`, operators, `snake_case`, developer terms, curated pronunciation and acronym spelling, while protecting paths and file names. Units run before number normalization, word rules after it, so nothing is normalized twice. The worker only joins and synthesizes the resulting chunks. Pace requires a style. Normalization never edits the written response shown in the interface. The generated audio remains dependent on the model.

### Privacy and providers

Libra runs offline after installation. OpenRouter, Groq and configured OpenAI-compatible transcription endpoints can send audio to external services. Choose local Whisper if that is not appropriate. Configure your own credentials; none are included. Dictation checkpoints are stored locally by the plugin.

OpenWhispr does not support the legacy Unix socket. Its server is bound only to `127.0.0.1`, using a dynamically chosen port and a fresh random route prefix on every launch (including health/model-load routes). Static files are served only from an empty private temporary directory; credentials are not forwarded to the process. The prefix reduces accidental/browser access but is not authentication against local users who can inspect process arguments. Port selection has a brief close/bind race: a collision fails startup, never falls back to a public address. This is a different isolation boundary from the legacy private Unix socket. The worker is killed and its temporary directory removed on stop/startup failure.

## Tests

JavaScript tests include Markdown/PT-BR normalization, worker transport, PCM playback, automatic reading, dictation reliability, FIFO behavior and settings. Python installer and CUDA streaming tests require NumPy:

```sh
python -m unittest discover -s tests -p 'local_setup_test.py'
python -m unittest discover -s tests -p 'cuda_streaming_test.py'
```

## Licensing

Plugin code is distributed under the original MIT license. Third-party runtimes, dependencies and model weights keep their own licenses. The OpenWhispr runtime is downloaded from its GitHub release, not built or republished by this project; setup preserves the included CUDA license and retrieves the upstream MIT license with a pinned digest. The vendored `tools/tts-normalize` WebAssembly is MIT, © 2026 Paradoxe Ngwasi; see its README and LICENSE. Do not assume the plugin license applies to those assets.
