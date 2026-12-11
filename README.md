# OpenCode Voice — Libra TTS fork

Modified fork of [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice). Original author: NakamuraIA. The MIT license is preserved.

Offline Libra TTS with incremental playback, eight voices, styles, Portuguese normalization, shared reading queue, volume control and a configurable automatic-reading shortcut. Dictation supports local Whisper, OpenRouter, Groq and a configurable OpenAI-compatible transcription server.

**Libra is the only text-to-speech engine. The plugin package does not embed model weights; they are downloaded separately from the versioned release. No organization-specific integrations or credentials are included.**

## Installation

### 1. Install the plugin

```sh
opencode plugin add github:FerOliveira-dev/opencode-plugin-voice
```

Use OpenCode Desktop 2.x. Installing the plugin does **not** download models or prepare runtimes.

### 2. Check the prerequisites

The terminal installer supports **Apple Silicon Macs** and **Ubuntu/Linux with NVIDIA**. Linux/CUDA support is experimental.

Both systems need:

- Node.js 20+ with `npm`/`npx` for the setup command;
- Python 3.11, 3.12 or 3.13, with `venv` support;
- Git and C/C++ build tools;
- several GB of free disk space for models, dependencies and temporary build files.

On Mac, install the Xcode Command Line Tools. On Ubuntu, verify that the NVIDIA driver works with `nvidia-smi`. Whisper with CUDA also requires the CUDA Toolkit and `nvcc` on `PATH`. The installer does not install drivers, the CUDA Toolkit, Homebrew or system packages, and does not use `sudo`.

### 3. Prepare the models

Run this explicit setup command in a terminal after adding the plugin:

```sh
npx --yes --package=https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/voice-setup-v3/tools/voice-setup-cli/cli.tgz voice-setup --confirm
```

It preflights the platform, Python and build tools, then prepares and validates **both Libra and Whisper**. The terminal shows detailed output. You can rerun it to repair or resume an interrupted setup; verified files are reused. The Settings → Voice page only reports whether the required files are present.

Libra creates an isolated Python environment and downloads about 1 GB of model files. Whisper downloads the `large-v3-turbo-q5_0` model (about 547 MiB) and compiles the local `whisper.cpp` server. On Ubuntu, Libra also installs PyTorch with CUDA, which may require several additional GB. Setup can take a while; completed files are reused and partial downloads can be resumed.

Files are stored in `~/.local/share/opencode/voice-models/`. Do not copy a `.venv` from another computer. The setup command prepares both components together: Libra for read-aloud and Whisper for local dictation.

### Network access required

The setup command gets its small installer package from GitHub and npm packages from the npm registry; model runtimes use PyPI and, on Ubuntu, the PyTorch CUDA index. Model files plus their pinned checksums come from the versioned [GitHub Release](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1). None of these downloads require Hugging Face. GitHub assets redirect to `release-assets.githubusercontent.com`; access to that host must be tested on restricted networks. Do not bypass organizational network controls; ask your administrator to allow the required domains.

### Ubuntu notes

- Setup checks the NVIDIA driver with `nvidia-smi`; Whisper CUDA also needs `nvcc`.
- PyTorch's CUDA package in the Python environment does not replace the CUDA Toolkit required to compile Whisper.
- Keep CUDA Toolkit directories on `PATH` when launching OpenCode.
- Compilation and inference depend on the local GPU and drivers; Linux/CUDA support is experimental and still needs validation on real hardware.

For privacy, worker details, tests and runtime layout, see [FORK.md](FORK.md). Runtime and model files have their own licenses; see [Licensing](FORK.md#licensing). The Brazilian Portuguese guide is also available in [README.pt-BR.md](README.pt-BR.md).

```sh
npm install
npm run typecheck
npm test
npm run build
```

Python installer and CUDA streaming tests require NumPy. OpenCode Desktop 2.x is required; the GUI API is experimental.
