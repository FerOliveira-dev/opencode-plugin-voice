"""Explicit, resumable preparation. Never invoked by package installation."""
import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

LIBRA_REVISION = "2642632179db91866041ba1a90d0988705217a09"
LIBRA_SOURCE_FILES = ("__init__.py", "api.py", "config.py", "frontend.py", "prompt.py")
LIBRA_MODEL_FILES = ("config.json", "tokenizer.json", "model.safetensors", "codec.safetensors",
                     "frontend/en_lexicon.tsv", "frontend/en_acronyms.txt", "frontend/zh_rare_tokens.json")


def missing_files(directory, names):
    return [name for name in names if not (directory / name).is_file() or (directory / name).stat().st_size == 0]


def validate_libra_source(source, backend):
    names = [f"libra_tts/{name}" for name in LIBRA_SOURCE_FILES]
    names.append(f"libra_tts/{'torch' if backend == 'cuda' else 'mlx'}_backend.py")
    missing = missing_files(source, names)
    if missing:
        raise ValueError("Código Libra incompleto; arquivos ausentes ou vazios: " + ", ".join(missing) + ". Os arquivos existentes foram preservados.")


def prepare_libra_model(python, source, directory, backend):
    target = directory / "model"
    missing = missing_files(target, LIBRA_MODEL_FILES)
    if not missing:
        report("Reutilizando pesos locais do Libra; sem consultar o Hugging Face")
        return
    inconsistent = [name for name in missing if (target / name).exists()]
    if inconsistent:
        raise ValueError("Arquivos locais Libra vazios ou inconsistentes; preservados: " + ", ".join(inconsistent))
    report("Baixando/reutilizando arquivos ausentes do Libra: " + ", ".join(missing))
    run([str(python), "-c", "import sys; sys.path.insert(0, sys.argv[1]); "
         "from libra_tts.config import model_dir; import shutil; from pathlib import Path; "
         f"cached=Path(model_dir('Ekam/Libra-TTS','{backend}')); target=Path(sys.argv[2]); "
         "target.mkdir(exist_ok=True)\n"
         "for name in sys.argv[3:]:\n"
         "    destination = target / name\n"
         "    if destination.exists():\n"
         "        continue\n"
         "    destination.parent.mkdir(parents=True, exist_ok=True)\n"
         "    shutil.copy2(cached / name, destination)\n", str(source), str(target), *missing])
    remaining = missing_files(target, LIBRA_MODEL_FILES)
    if remaining:
        raise ValueError("Modelo Libra incompleto; arquivos ausentes ou vazios: " + ", ".join(remaining))


def backend_for(system, machine):
    if system == "Darwin" and machine == "arm64":
        return "mlx"
    if system == "Linux" and machine in ("x86_64", "aarch64"):
        return "cuda"
    raise ValueError("Suporta Mac Apple Silicon e Linux com GPU NVIDIA/CUDA.")


def check_cuda(toolkit=False):
    if not shutil.which("nvidia-smi"):
        raise ValueError("Driver NVIDIA ausente: instale o driver e confirme nvidia-smi antes de continuar.")
    run(["nvidia-smi", "--query-gpu=name,driver_version", "--format=csv,noheader"])
    if toolkit and not shutil.which("nvcc"):
        raise ValueError("Whisper CUDA exige CUDA Toolkit (nvcc). Instale-o antes de compilar; o plugin não instala drivers nem usa sudo.")


def report(message):
    print(json.dumps({"message": message}), flush=True)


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
        run([str(python), "-m", "pip", "install", str(source)])
    else:
        report("Reutilizando código local sem metadados de pacote; instalando somente dependências")
        dependencies = ["numpy>=1.24", "tokenizers>=0.20", "soundfile>=0.12", "huggingface_hub>=0.24"]
        if backend == "mlx":
            dependencies.append("mlx>=0.29")
        run([str(python), "-m", "pip", "install", *dependencies])
    prepare_libra_model(python, source, directory, backend)
    report("Validando síntese Libra offline")
    run([str(python), "-c", "import sys; sys.path.insert(0, sys.argv[2]); from libra_tts import LibraTTS; import numpy as np; "
         f"m=LibraTTS(model=sys.argv[1],backend='{backend}',batch_size=1,compile=False); "
          "a=m.synthesize('Olá.',voice='nina',lang='pt'); assert a.size and np.isfinite(a).all()", str(directory / "model"), str(source)])


def prepare_whisper(base):
    backend = backend_for(platform.system(), platform.machine())
    if backend == "cuda":
        check_cuda(toolkit=True)
    directory = base / "whisper-cpp"
    directory.mkdir(parents=True, exist_ok=True)
    executable = directory / "bin/whisper-server"
    if not executable.exists():
        if not shutil.which("clang") and not shutil.which("cc"):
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
        report("Compilando whisper-server; pode levar alguns minutos")
        run([cmake, "-S", str(source), "-B", str(build), "-DCMAKE_BUILD_TYPE=Release", *(["-DGGML_CUDA=ON"] if backend == "cuda" else [])])
        run([cmake, "--build", str(build), "--target", "whisper-server", "-j", "4", "--config", "Release"])
        executable.parent.mkdir(exist_ok=True)
        # Keep libraries alongside the server and retain the build tree (rpaths).
        for file in (build / "bin").iterdir():
            if file.is_file():
                shutil.copy2(file, executable.parent / file.name)
        if not executable.exists():
            raise ValueError("A compilação não produziu whisper-server.")
    report("Consultando metadados oficiais do modelo Whisper")
    name = "ggml-large-v3-turbo-q5_0.bin"
    with urllib.request.urlopen("https://huggingface.co/api/models/ggerganov/whisper.cpp?blobs=true", timeout=30) as response:
        metadata = json.load(response)
    entry = next(item for item in metadata["siblings"] if item["rfilename"] == name)
    revision = metadata["sha"]
    lfs = entry["lfs"]
    report("Baixando/reutilizando Whisper large-v3-turbo Q5")
    verified_download(f"https://huggingface.co/ggerganov/whisper.cpp/resolve/{revision}/{name}",
                      base / "whisper-cpp" / name, lfs["sha256"], lfs["size"])
    run([str(executable), "--help"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("component", choices=["libra", "whisper"])
    parser.add_argument("--confirm", action="store_true")
    parser.add_argument("--destination", type=Path, help="Diretório isolado para testar sem alterar a instalação atual")
    args = parser.parse_args()
    if not args.confirm:
        parser.error("Downloads e instalação exigem --confirm")
    backend_for(platform.system(), platform.machine())
    if not (3, 11) <= sys.version_info[:2] <= (3, 13):
        raise ValueError("Use Python 3.11, 3.12 ou 3.13 para compatibilidade com os runtimes fixados.")
    base = args.destination or Path.home() / ".local/share/opencode/voice-models"
    (prepare_libra if args.component == "libra" else prepare_whisper)(base)
    report("Preparação concluída")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report(str(error))
        sys.exit(1)
