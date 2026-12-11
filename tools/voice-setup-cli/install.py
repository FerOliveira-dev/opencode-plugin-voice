"""Explicit, resumable setup for the Libra and Whisper local runtimes."""
import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

LIBRA_REVISION = "2642632179db91866041ba1a90d0988705217a09"
MODEL_RELEASE_TAG = "voice-models-v1"
MODEL_RELEASE_URL = f"https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/download/{MODEL_RELEASE_TAG}"
MODEL_MANIFEST_URL = f"{MODEL_RELEASE_URL}/manifest.json"
MODEL_MANIFEST_SHA256 = "a767741faffd672c2f83addba8fbb6256b3985644f03b7084f734d08f39ad13f"
MODEL_MANIFEST_MAX_BYTES = 64 * 1024
LIBRA_SOURCE_FILES = ("__init__.py", "api.py", "config.py", "frontend.py", "prompt.py")
LIBRA_MODEL_FILES = ("config.json", "tokenizer.json", "model.safetensors", "codec.safetensors",
                     "frontend/en_lexicon.tsv", "frontend/en_acronyms.txt", "frontend/zh_rare_tokens.json")
WHISPER_MODEL_FILE = "ggml-large-v3-turbo-q5_0.bin"
CUDA_DEFAULT_ROOTS = ("/usr/local/cuda", "/opt/cuda")


def missing_files(directory, names):
    return [name for name in names if not (directory / name).is_file() or (directory / name).stat().st_size == 0]


def validate_libra_source(source, backend):
    names = [f"libra_tts/{name}" for name in LIBRA_SOURCE_FILES]
    names.append(f"libra_tts/{'torch' if backend == 'cuda' else 'mlx'}_backend.py")
    missing = missing_files(source, names)
    if missing:
        raise ValueError("Código Libra incompleto; arquivos ausentes ou vazios: " + ", ".join(missing) + ". Os arquivos existentes foram preservados.")


def load_model_manifest():
    with urllib.request.urlopen(MODEL_MANIFEST_URL, timeout=30) as response:
        data = response.read(MODEL_MANIFEST_MAX_BYTES + 1)
    if len(data) > MODEL_MANIFEST_MAX_BYTES:
        raise ValueError("Manifesto de modelos excedeu o tamanho permitido.")
    if hashlib.sha256(data).hexdigest() != MODEL_MANIFEST_SHA256:
        raise ValueError("Manifesto de modelos não corresponde à versão fixada no instalador.")
    try:
        manifest = json.loads(data)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError("Manifesto de modelos inválido.") from error
    if not isinstance(manifest, dict) or manifest.get("release") != MODEL_RELEASE_TAG or not isinstance(manifest.get("assets"), list):
        raise ValueError("Manifesto de modelos inválido ou de outra release.")
    return manifest


def download_model_assets(component, destination, names):
    if component not in ("libra", "whisper"):
        raise ValueError("Componente de modelo inválido.")
    manifest = load_model_manifest()
    prefix = component
    entries = {}
    for asset in manifest["assets"]:
        if not isinstance(asset, dict) or not isinstance(asset.get("path"), str):
            raise ValueError("Manifesto contém uma entrada de modelo inválida.")
        if asset["path"] in entries:
            raise ValueError("Manifesto contém caminhos de modelo duplicados.")
        entries[asset["path"]] = asset

    destination.mkdir(parents=True, exist_ok=True)
    for name in names:
        manifest_path = f"{prefix}/{name}"
        asset = entries.get(manifest_path)
        if not asset:
            raise ValueError(f"Arquivo ausente no manifesto de modelos: {manifest_path}")
        asset_name = asset.get("asset")
        digest = asset.get("sha256")
        size = asset.get("bytes")
        expected_url = f"{MODEL_RELEASE_URL}/{asset_name}" if isinstance(asset_name, str) else ""
        if (not asset_name or Path(asset_name).name != asset_name or not re.fullmatch(r"[A-Za-z0-9._-]+", asset_name)
                or asset_name != Path(name).name or asset.get("download_url") != expected_url
                or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                or type(size) is not int or size <= 0):
            raise ValueError(f"Entrada inválida no manifesto de modelos: {manifest_path}")
        report(f"Baixando/reutilizando {component}: {name}")
        verified_download(expected_url, destination / name, digest, size)


def prepare_libra_model(directory):
    download_model_assets("libra", directory / "model", LIBRA_MODEL_FILES)


def backend_for(system, machine):
    if system == "Darwin" and machine == "arm64":
        return "mlx"
    if system == "Linux" and machine in ("x86_64", "aarch64"):
        return "cuda"
    raise ValueError("Suporta Mac Apple Silicon e Linux com GPU NVIDIA/CUDA.")


def cuda_toolkit_root():
    configured = next((os.environ[name] for name in ("CUDAToolkit_ROOT", "CUDA_HOME", "CUDA_PATH") if os.environ.get(name)), None)
    nvcc = shutil.which("nvcc")
    candidates = [Path(configured)] if configured else ([Path(nvcc).resolve().parent.parent] if nvcc else [])
    if not configured:
        candidates.extend(Path(value) for value in CUDA_DEFAULT_ROOTS)
    for root in candidates:
        libraries = (root / "lib64", root / "lib")
        includes = (root / "include",)
        targets = root / "targets"
        if targets.is_dir():
            libraries += tuple(targets.glob("*/lib"))
            includes += tuple(targets.glob("*/include"))
        if ((root / "bin/nvcc").is_file() and os.access(root / "bin/nvcc", os.X_OK)
                and any((directory / "cuda_runtime.h").is_file() for directory in includes)
                and any((directory / "libcudart.so").is_file() for directory in libraries)):
            return root.resolve()
    raise ValueError("CUDA Toolkit completo não encontrado: são necessários nvcc executável, cuda_runtime.h e libcudart.so. Configure CUDAToolkit_ROOT para a raiz do Toolkit. Um launcher nvcc de um ambiente Python não é suficiente.")


def check_cuda(toolkit=False):
    if not shutil.which("nvidia-smi"):
        raise ValueError("Driver NVIDIA ausente: instale o driver e confirme nvidia-smi antes de continuar.")
    run(["nvidia-smi", "--query-gpu=name,driver_version", "--format=csv,noheader"])
    if toolkit:
        cuda_toolkit_root()


def has_cxx_toolchain():
    has_c = any(shutil.which(name) for name in ("clang", "cc", "gcc"))
    has_cxx = any(shutil.which(name) for name in ("clang++", "c++", "g++"))
    return has_c and has_cxx


def report(message):
    print(message, flush=True)


def run(command):
    # Do not forward shell environment credentials to installers.
    environment = {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR", "LANG") if key in os.environ}
    subprocess.run(command, check=True, env=environment, stdout=sys.stderr, stderr=sys.stderr)


def verified_download(url, target, digest, size):
    if target.exists():
        with target.open("rb") as existing:
            valid = target.stat().st_size == size and hashlib.file_digest(existing, "sha256").hexdigest() == digest
        if valid:
            report(f"Reutilizando {target.name}")
            return
        raise ValueError(f"Arquivo existente não corresponde ao modelo oficial: {target.name}. Preserve-o e revise antes de continuar.")
    partial = target.with_name(target.name + ".part")
    target.parent.mkdir(parents=True, exist_ok=True)
    offset = partial.stat().st_size if partial.exists() else 0
    request = urllib.request.Request(url, headers={"Range": f"bytes={offset}-"} if offset else {})
    with urllib.request.urlopen(request, timeout=60) as response:
        resume = offset and response.status == 206
        if resume and not response.headers.get("Content-Range", "").startswith(f"bytes {offset}-"):
            raise ValueError("Resposta de retomada inválida")
        with partial.open("ab" if resume else "wb") as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
                if output.tell() > size:
                    raise ValueError("Download excedeu o tamanho oficial")
    with partial.open("rb") as source:
        valid = partial.stat().st_size == size and hashlib.file_digest(source, "sha256").hexdigest() == digest
    if not valid:
        raise ValueError(f"Download incompleto ou checksum inválido: {target.name}")
    partial.rename(target)


def prepare_libra(base):
    backend = backend_for(platform.system(), platform.machine())
    if backend == "cuda":
        check_cuda()
    directory = base / "libra-tts"
    directory.mkdir(parents=True, exist_ok=True)
    source = directory / "source"
    if not source.exists():
        report("Obtendo código oficial do Libra (revisão fixa)")
        run(["git", "clone", "https://github.com/ekambrar100/Libra-TTS.git", str(source)])
        run(["git", "-C", str(source), "checkout", LIBRA_REVISION])
    validate_libra_source(source, backend)
    python = directory / ".venv/bin/python"
    if not python.exists():
        report("Criando ambiente Python isolado")
        run([sys.executable, "-m", "venv", str(directory / ".venv")])
    report("Instalando dependências do runtime")
    if backend == "cuda":
        report("Instalando PyTorch 2.9.1 / CUDA 12.8 no ambiente isolado (download adicional de vários GB)")
        run([str(python), "-m", "pip", "install", "torch==2.9.1", "--index-url", "https://download.pytorch.org/whl/cu128"])
        run([str(python), "-c", "import torch; assert torch.cuda.is_available(), 'PyTorch não inicializou CUDA; confira driver/GPU' "])
        run([str(python), "-m", "pip", "install", "safetensors>=0.4"])
    if (source / "pyproject.toml").is_file():
        run([str(python), "-m", "pip", "install", "--no-deps", str(source)])
    else:
        report("Reutilizando código local sem metadados de pacote; instalando dependências compatíveis")
    dependencies = ["numpy>=1.24", "tokenizers>=0.20", "soundfile>=0.12"]
    if backend == "mlx":
        dependencies.append("mlx>=0.29")
    run([str(python), "-m", "pip", "install", *dependencies])
    prepare_libra_model(directory)
    report("Validando síntese Libra offline")
    run([str(python), "-c", "import sys; sys.path.insert(0, sys.argv[2]); from libra_tts import LibraTTS; import numpy as np; "
         f"m=LibraTTS(model=sys.argv[1],backend='{backend}',batch_size=1,compile=False); "
          "a=m.synthesize('Olá.',voice='nina',lang='pt'); assert a.size and np.isfinite(a).all()", str(directory / "model"), str(source)])


def prepare_whisper(base):
    backend = backend_for(platform.system(), platform.machine())
    directory = base / "whisper-cpp"
    executable = directory / "bin/whisper-server"
    if backend == "cuda":
        check_cuda(toolkit=not executable.exists())
    directory.mkdir(parents=True, exist_ok=True)
    if not executable.exists():
        if not has_cxx_toolchain():
            raise ValueError("Instale as ferramentas de desenvolvimento C/C++ antes de compilar Whisper. Não serão instaladas silenciosamente.")
        source = directory / "source"
        if not source.exists():
            report("Obtendo servidor Whisper oficial (v1.9.6)")
            run(["git", "clone", "--depth", "1", "--branch", "v1.9.6", "https://github.com/ggml-org/whisper.cpp.git", str(source)])
        tag = subprocess.check_output(["git", "-C", str(source), "describe", "--tags", "--exact-match"], text=True).strip()
        if tag != "v1.9.6":
            raise ValueError("Código Whisper existente tem outra versão; não será sobrescrito.")
        environment = directory / ".build-env"
        if not (environment / "bin/python").exists():
            run([sys.executable, "-m", "venv", str(environment)])
        report("Preparando CMake isolado para compilar o servidor")
        run([str(environment / "bin/python"), "-m", "pip", "install", "cmake==3.31.6"])
        cmake = str(environment / "bin/cmake")
        build = source / "build"
        cuda_flags = []
        if backend == "cuda":
            toolkit = cuda_toolkit_root()
            report(f"Usando CUDA Toolkit completo em {toolkit}")
            cuda_flags = ["-DGGML_CUDA=ON", f"-DCUDAToolkit_ROOT={toolkit}", f"-DCMAKE_CUDA_COMPILER={toolkit / 'bin/nvcc'}"]
        report("Compilando whisper-server; pode levar alguns minutos")
        run([cmake, "-S", str(source), "-B", str(build), "-DCMAKE_BUILD_TYPE=Release", *cuda_flags])
        run([cmake, "--build", str(build), "--target", "whisper-server", "-j", "4", "--config", "Release"])
        executable.parent.mkdir(exist_ok=True)
        # Keep libraries alongside the server and retain the build tree (rpaths).
        for file in (build / "bin").iterdir():
            if file.is_file():
                shutil.copy2(file, executable.parent / file.name)
        if not executable.exists():
            raise ValueError("A compilação não produziu whisper-server.")
    download_model_assets("whisper", directory, (WHISPER_MODEL_FILE,))
    run([str(executable), "--help"])


def preflight(components, base):
    backend_for(platform.system(), platform.machine())
    if not (3, 11) <= sys.version_info[:2] <= (3, 13):
        raise ValueError("Use Python 3.11, 3.12 ou 3.13 para compatibilidade com os runtimes fixados.")

    libra_source = base / "libra-tts/source"
    whisper_directory = base / "whisper-cpp"
    whisper_source = whisper_directory / "source"
    whisper_executable = whisper_directory / "bin/whisper-server"
    whisper_needs_build = "whisper" in components and not whisper_executable.is_file()
    needs_git = ("libra" in components and not libra_source.exists()) or (whisper_needs_build and not whisper_source.exists())
    if (needs_git or (whisper_needs_build and whisper_source.exists())) and not shutil.which("git"):
        raise ValueError("Git não encontrado. Instale Git e tente novamente.")
    if whisper_needs_build and not has_cxx_toolchain():
        raise ValueError("Compiladores C e C++ não encontrados. Instale as ferramentas de desenvolvimento e tente novamente.")

    backend = backend_for(platform.system(), platform.machine())
    if backend == "cuda":
        if "libra" in components:
            check_cuda()
        if "whisper" in components:
            check_cuda(toolkit=whisper_needs_build)

    if whisper_needs_build and whisper_source.exists():
        tag = subprocess.check_output(["git", "-C", str(whisper_source), "describe", "--tags", "--exact-match"], text=True).strip()
        if tag != "v1.9.6":
            raise ValueError("O código Whisper existente não é v1.9.6; ele foi preservado e não será sobrescrito.")


def prepare_all(base):
    components = ("libra", "whisper")
    report("Verificando os pré-requisitos para Libra e Whisper antes de instalar.")
    preflight(components, base)
    report("Pré-checagem concluída. Preparando Libra (1/2).")
    prepare_libra(base)
    report("Libra validado. Preparando Whisper (2/2).")
    prepare_whisper(base)
    report("Libra e Whisper foram preparados e validados.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("component", choices=["all", "libra", "whisper"])
    parser.add_argument("--confirm", action="store_true")
    parser.add_argument("--destination", type=Path, help="Diretório isolado para testar sem alterar a instalação atual")
    args = parser.parse_args()
    if not args.confirm:
        parser.error("Downloads e instalação exigem --confirm. A execução de 'all' prepara ambos os modelos locais.")
    base = args.destination or Path.home() / ".local/share/opencode/voice-models"
    if args.component == "all":
        prepare_all(base)
    else:
        preflight((args.component,), base)
        (prepare_libra if args.component == "libra" else prepare_whisper)(base)
        report("Preparação concluída")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report(str(error))
        sys.exit(1)
