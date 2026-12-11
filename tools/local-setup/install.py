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
    directory = base / "libra-tts"
    directory.mkdir(parents=True, exist_ok=True)
    source = directory / "source"
    if not source.exists():
        report("Obtendo código oficial do Libra (revisão fixa)")
        run(["git", "clone", "https://github.com/ekambrar100/Libra-TTS.git", str(source)])
        run(["git", "-C", str(source), "checkout", LIBRA_REVISION])
    revision = subprocess.check_output(["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    if revision != LIBRA_REVISION:
        raise ValueError("Código Libra existente tem outra revisão; não será sobrescrito.")
    python = directory / ".venv/bin/python"
    if not python.exists():
        report("Criando ambiente Python isolado")
        run([sys.executable, "-m", "venv", str(directory / ".venv")])
    report("Instalando dependências do runtime")
    run([str(python), "-m", "pip", "install", str(source), "num2words"])
    report("Baixando/reutilizando pesos oficiais do Libra (~1 GB)")
    # The upstream downloader uses its cache to resume/reuse completed assets.
    run([str(python), "-c", "from libra_tts.config import model_dir; import shutil; from pathlib import Path; "
         "cached=Path(model_dir('Ekam/Libra-TTS','mlx')); target=Path(__import__('sys').argv[1]); "
         "target.mkdir(exist_ok=True); "
         "[(shutil.copytree(p,target/p.name) if p.is_dir() else shutil.copy2(p,target/p.name)) "
         "for p in cached.iterdir() if p.name in ('config.json','tokenizer.json','model.safetensors','codec.safetensors','frontend') and not (target/p.name).exists()]",
         str(directory / "model")])
    report("Validando síntese Libra offline")
    run([str(python), "-c", "from libra_tts import LibraTTS; import numpy as np; import sys; "
         "m=LibraTTS(model=sys.argv[1],backend='mlx',batch_size=1); "
         "a=m.synthesize('Olá.',voice='nina',lang='pt'); assert a.size and np.isfinite(a).all()", str(directory / "model")])


def prepare_whisper(base):
    directory = base / "whisper-cpp"
    directory.mkdir(parents=True, exist_ok=True)
    executable = directory / "bin/whisper-server"
    if not executable.exists():
        if not shutil.which("clang"):
            raise ValueError("Instale as ferramentas de desenvolvimento da Apple antes de compilar Whisper. Não serão instaladas silenciosamente.")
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
        run([cmake, "-S", str(source), "-B", str(build), "-DCMAKE_BUILD_TYPE=Release"])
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
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("A preparação guiada inicial suporta somente Mac Apple Silicon.")
    if sys.version_info < (3, 11):
        raise ValueError("Use Python 3.11 ou superior.")
    base = args.destination or Path.home() / ".local/share/opencode/voice-models"
    (prepare_libra if args.component == "libra" else prepare_whisper)(base)
    report("Preparação concluída")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report(str(error))
        sys.exit(1)
