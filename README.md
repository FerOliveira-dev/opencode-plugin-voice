# OpenCode Voice — Libra TTS fork

Modified fork of [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice). Original author: NakamuraIA. The MIT license is preserved.

Offline Libra TTS with incremental playback, eight voices, styles, Portuguese normalization, shared reading queue, volume control and a configurable automatic-reading shortcut. Dictation supports local Whisper, OpenRouter, Groq and a configurable OpenAI-compatible transcription server.

**Libra is the only text-to-speech engine. The plugin package does not embed model weights; they are downloaded separately from the versioned release. No organization-specific integrations or credentials are included.**

## Installation

### Install and prepare everything

Run this single command in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh
```

The command asks OpenCode to install the plugin, locates the project files OpenCode downloaded, and runs setup from that exact package directory. It installs and validates Node.js 22 and Python 3.12 locally without `sudo`, then prepares **both Libra and Whisper**. You do not need to clone the project or install Node.js or Python first. Use OpenCode Desktop 2.x.

The setup supports **Apple Silicon Macs** and **Ubuntu/Linux with NVIDIA**. Linux/CUDA support is experimental. It requires `curl`, `tar`, a SHA-256 utility, Git, and C/C++ build tools. On Mac, install the Xcode Command Line Tools. On Ubuntu, the NVIDIA driver must work (`nvidia-smi`), and Whisper with CUDA requires the CUDA Toolkit with `nvcc` on `PATH`. Setup does not install drivers, Homebrew, system packages or compilers, and does not use `sudo`.

To install only the local language runtimes without downloading models:

```sh
curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh -s -- --bootstrap-only
```

You can run the full command again to resume setup; it asks OpenCode to update the plugin first so repairs use the latest installer, while verified model files are reused. If the update fails, setup stops instead of executing a stale cached installer. The Settings → Voice page only reports whether the required files are present.

Libra creates an isolated Python environment and downloads about 1 GB of model files. Whisper downloads the `large-v3-turbo-q5_0` model (about 547 MiB) and compiles the local `whisper.cpp` server. On Ubuntu, Libra also installs PyTorch with CUDA, which may require several additional GB. Setup can take a while; completed files are reused and partial downloads can be resumed.

Files are stored in `~/.local/share/opencode/voice-models/`. Do not copy a `.venv` from another computer. The setup command prepares both components together: Libra for read-aloud and Whisper for local dictation.

### Network access required

The bootstrap script comes from `raw.githubusercontent.com`; OpenCode obtains the plugin from GitHub and its JavaScript dependencies from the npm registry. Setup downloads Node.js from the official distribution, uv and its managed Python runtime, Python dependencies from PyPI, and on Ubuntu the PyTorch CUDA index. Model files and their pinned checksums come from the versioned [GitHub Release](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1). Model downloads and checksums do not use Hugging Face. GitHub assets redirect to `release-assets.githubusercontent.com`; access to that host must be tested on restricted networks. Do not bypass organizational network controls; ask your administrator to allow the required domains.

### Ubuntu notes

- Setup checks the NVIDIA driver with `nvidia-smi`; Whisper CUDA also needs `nvcc`.
- Whisper's preflight requires a complete Toolkit: an executable compiler, headers and `libcudart.so`. Setup checks the Toolkit containing `nvcc` on `PATH`, then conventional `/usr/local/cuda` and `/opt/cuda` locations. For a custom installation, export `CUDAToolkit_ROOT` to the Toolkit root before running setup; `CUDA_HOME` and `CUDA_PATH` are also accepted. An explicitly configured but incomplete root raises an error instead of silently choosing another installation.
- PyTorch's CUDA package in the Python environment does not replace the CUDA Toolkit required to compile Whisper.
- Keep CUDA Toolkit directories on `PATH` when launching OpenCode.
- Compilation and inference depend on the local GPU and drivers; Linux/CUDA support is experimental and still needs validation on real hardware.

For privacy, worker details, tests and runtime layout, see [FORK.md](FORK.md). Runtime and model files have their own licenses; see [Licensing](FORK.md#licensing). The Brazilian Portuguese guide is also available in [README.pt-BR.md](README.pt-BR.md).

```sh
npm install
npm run typecheck
npm test
npm run build:dist
```

Python installer and CUDA streaming tests require NumPy. OpenCode Desktop 2.x is required; the GUI API is experimental.
