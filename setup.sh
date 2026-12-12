#!/bin/sh
set -eu

NODE_VERSION="v22.22.3"
UV_VERSION="0.13.14"
PYTHON_VERSION="3.12.12"
PLUGIN_NAME="opencode-to-speech"
PLUGIN_SPEC="github:FerOliveira-dev/opencode-to-speech"
PLUGIN_GIT_URL="https://github.com/FerOliveira-dev/opencode-to-speech.git"
LEGACY_PLUGIN_NAME="opencode-plugin-voice"

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'Setup interrompido: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Uso: curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-to-speech/main/setup.sh | sh
     ou ./setup.sh [--bootstrap-only | --help]

Instala uma revisão Git exata do plugin pelo OpenCode e prepara Node.js, Python, Libra e Whisper.
O instalador consulta main e passa o SHA completo ao comando opencode plugin add.
--bootstrap-only instala e valida Node.js e Python, sem baixar modelos.
EOF
}

MODE="install"
INSTALLED_PACKAGE=0
case "${1:-}" in
  "") ;;
  --confirm) ;;
  --bootstrap-only) MODE="bootstrap-only" ;;
  --installed) INSTALLED_PACKAGE=1 ;;
  --installed-bootstrap-only) INSTALLED_PACKAGE=1; MODE="bootstrap-only" ;;
  --help|-h) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then
  usage >&2
  exit 2
fi

if [ "$INSTALLED_PACKAGE" -eq 1 ]; then
  SCRIPT_DIR=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
  [ -f "$SCRIPT_DIR/package.json" ] || fail "setup instalado fora da pasta do pacote OpenCode."
fi

if [ "$INSTALLED_PACKAGE" -eq 0 ]; then
  OPENCODE_BIN=$(command -v opencode 2>/dev/null || true)
  [ -n "$OPENCODE_BIN" ] || fail "OpenCode não foi encontrado no PATH. Instale o OpenCode e abra um terminal que reconheça o comando opencode."
  command -v git >/dev/null 2>&1 || fail "Git não encontrado; é necessário para consultar a revisão e instalar o pacote pelo OpenCode."
  say "Consultando a revisão atual do plugin, sem clonar o projeto."
  REMOTE_REF=$(git ls-remote "$PLUGIN_GIT_URL" refs/heads/main) || fail "não foi possível consultar a revisão do plugin no GitHub."
  REVISION=$(printf '%s\n' "$REMOTE_REF" | awk '$2 == "refs/heads/main" {print $1}')
  [ "${#REVISION}" -eq 40 ] || [ "${#REVISION}" -eq 64 ] || fail "o GitHub não retornou uma revisão completa para main."
  case "$REVISION" in *[!0-9a-f]*) fail "revisão Git inválida." ;; esac
  PINNED_SPEC="$PLUGIN_SPEC#$REVISION"
  say "Instalando a revisão exata do plugin pelo OpenCode: $REVISION"
  "$OPENCODE_BIN" plugin add "$PINNED_SPEC" || fail "o OpenCode não conseguiu instalar a revisão exata do plugin."

  DEBUG_PATHS=$("$OPENCODE_BIN" debug paths) || fail "não foi possível consultar os diretórios do OpenCode."
  CACHE_ROOT=$(printf '%s\n' "$DEBUG_PATHS" | sed -n 's/^cache[[:space:]]*//p' | sed -n '1p')
  [ -n "$CACHE_ROOT" ] || fail "o OpenCode não informou o diretório do cache."
  PACKAGE_DIR=""
  for candidate in "$CACHE_ROOT"/npm/*/*/node_modules/"$PLUGIN_NAME"; do
    [ -f "$candidate/../../package.json" ] || continue
    grep -Fq "\"$PINNED_SPEC\"" "$candidate/../../package.json" || continue
    [ -f "$candidate/package.json" ] || continue
    [ -f "$candidate/setup.sh" ] || continue
    [ -f "$candidate/tools/voice-setup-cli/install.py" ] || continue
    if grep -Eq '"name"[[:space:]]*:[[:space:]]*"opencode-to-speech"' "$candidate/package.json"; then
      if [ -z "$PACKAGE_DIR" ] || [ "$candidate/../../package.json" -nt "$PACKAGE_DIR/../../package.json" ]; then
        PACKAGE_DIR=$candidate
      fi
    fi
  done
  [ -n "$PACKAGE_DIR" ] || fail "o plugin foi instalado, mas os arquivos de setup não apareceram no cache esperado do OpenCode ($CACHE_ROOT/npm)."

  # Remove only superseded entries for this repository, after a valid install.
  # Existing files, models and cached revisions are never deleted here.
  "$OPENCODE_BIN" plugin remove "$PLUGIN_SPEC" || fail "não foi possível remover a referência antiga do Voice. A revisão nova e os arquivos existentes foram preservados."
  for candidate in "$CACHE_ROOT"/npm/*/*/node_modules/"$PLUGIN_NAME"; do
    [ -f "$candidate/../../package.json" ] || continue
    OLD_SPEC=$(grep -Eo '"github:FerOliveira-dev/opencode-to-speech#([0-9a-f]{40}|[0-9a-f]{64})"' "$candidate/../../package.json" | tr -d '"' | sed -n '1p')
    if [ -n "$OLD_SPEC" ] && [ "$OLD_SPEC" != "$PINNED_SPEC" ]; then
      "$OPENCODE_BIN" plugin remove "$OLD_SPEC" || fail "não foi possível remover uma referência antiga do Voice; os arquivos foram preservados."
    fi
  done
  for candidate in "$CACHE_ROOT"/npm/*/*/node_modules/"$LEGACY_PLUGIN_NAME"; do
    [ -f "$candidate/../../package.json" ] || continue
    LEGACY_SPECS=$(grep -Eo '"github:FerOliveira-dev/opencode-plugin-voice(#[0-9a-f]{40}|#[0-9a-f]{64})?"' "$candidate/../../package.json" | tr -d '"' | sort -u)
    for OLD_SPEC in $LEGACY_SPECS; do
      "$OPENCODE_BIN" plugin remove "$OLD_SPEC" || fail "não foi possível remover uma referência do plugin antigo; os arquivos foram preservados."
    done
  done

  say "Usando o projeto baixado pelo OpenCode em $PACKAGE_DIR"
  if [ "$MODE" = "bootstrap-only" ]; then
    exec sh "$PACKAGE_DIR/setup.sh" --installed-bootstrap-only
  fi
  exec sh "$PACKAGE_DIR/setup.sh" --installed
fi

case "$(uname -s):$(uname -m)" in
  Darwin:arm64)
    NODE_PLATFORM="darwin-arm64"
    NODE_SHA256="0da7ff74ef8611328c8212f17943368713a2ad953fb7d89a8c8a0eae87c23207"
    UV_ARCHIVE="uv-aarch64-apple-darwin.tar.gz"
    UV_SHA256="698daab0890891db80485b6f400c1952b322c651f0a2a0213ce933da91e6a368"
    ;;
  Linux:x86_64)
    NODE_PLATFORM="linux-x64"
    NODE_SHA256="c7a10d6816da8eaaa7534dd73c71c6e2b2c391dbbf845e364902d156615dd1b8"
    UV_ARCHIVE="uv-x86_64-unknown-linux-gnu.tar.gz"
    UV_SHA256="7102a7a85acbd33cd847451ead0b1e955ce28029e17ddb6bcc2bbc35f8fa2595"
    ;;
  Linux:aarch64|Linux:arm64)
    NODE_PLATFORM="linux-arm64"
    NODE_SHA256="cc8bc82b2dd0b595c3b95a4c3c9c8c350907cff011afbdee3d1379e812e1e3e3"
    UV_ARCHIVE="uv-aarch64-unknown-linux-gnu.tar.gz"
    UV_SHA256="491d65a789c851fd4c05d7bcd053086bcfd0c949f4bacf80dff267da2d2b16bc"
    ;;
  *) fail "plataforma não suportada: $(uname -s) $(uname -m)." ;;
esac

command -v tar >/dev/null 2>&1 || fail "tar não encontrado."
command -v env >/dev/null 2>&1 || fail "env não encontrado."
if command -v shasum >/dev/null 2>&1; then
  sha256() { shasum -a 256 "$1" | awk '{print $1}'; }
elif command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$1" | awk '{print $1}'; }
else
  fail "ferramenta SHA-256 não encontrada (shasum ou sha256sum)."
fi

clean_env() {
  env -i \
    HOME="$HOME_DIR" \
    PATH="$PATH" \
    TMPDIR="${TMPDIR:-/tmp}" \
    LANG="${LANG:-C}" \
    HTTP_PROXY="${HTTP_PROXY:-}" HTTPS_PROXY="${HTTPS_PROXY:-}" ALL_PROXY="${ALL_PROXY:-}" NO_PROXY="${NO_PROXY:-}" \
    http_proxy="${http_proxy:-}" https_proxy="${https_proxy:-}" all_proxy="${all_proxy:-}" no_proxy="${no_proxy:-}" \
    SSL_CERT_FILE="${SSL_CERT_FILE:-}" CURL_CA_BUNDLE="${CURL_CA_BUNDLE:-}" \
    "$@"
}

download() {
  url=$1
  target=$2
  if command -v curl >/dev/null 2>&1; then
    clean_env curl -q --fail --location --retry 3 --progress-bar --show-error --output "$target" "$url"
  elif command -v wget >/dev/null 2>&1; then
    clean_env wget --quiet --output-document="$target" "$url"
  else
    fail "curl ou wget não encontrado; é necessário para obter os runtimes fixados."
  fi
}

download_verified() {
  url=$1
  target=$2
  expected=$3
  say "Baixando $(basename "$target")"
  download "$url" "$target" || fail "não foi possível baixar $url."
  actual=$(sha256 "$target")
  if [ "$actual" != "$expected" ]; then
    rm -f "$target"
    fail "SHA-256 inválido para $(basename "$target"); arquivo removido."
  fi
}

HOME_DIR=${HOME:?A variável HOME precisa estar definida.}
RUNTIME_HOME=${VOICE_SETUP_RUNTIME_DIR:-"$HOME_DIR/.local/share/opencode/voice-setup"}
NODE_HOME="$RUNTIME_HOME/node-$NODE_VERSION"
RUNTIME_BIN="$RUNTIME_HOME/bin"
UV_BIN="$RUNTIME_BIN/uv"
NODE_BIN="$NODE_HOME/bin/node"
PYTHON_BIN="$RUNTIME_BIN/python3.12"
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/opencode-to-speech-setup.XXXXXX") || fail "não foi possível criar diretório temporário."
trap 'rm -rf "$TEMP_DIR"' EXIT HUP INT TERM
mkdir -p "$RUNTIME_BIN" "$RUNTIME_HOME"
PATH="$RUNTIME_BIN:$PATH"
export PATH

if [ -x "$NODE_BIN" ]; then
  [ "$($NODE_BIN --version)" = "$NODE_VERSION" ] || fail "Node.js existente em $NODE_HOME tem versão inesperada; foi preservado."
elif [ -e "$NODE_HOME" ]; then
  fail "já existe $NODE_HOME sem o Node.js esperado; o diretório foi preservado."
else
  NODE_ARCHIVE="node-$NODE_VERSION-$NODE_PLATFORM.tar.gz"
  download_verified "https://nodejs.org/dist/$NODE_VERSION/$NODE_ARCHIVE" "$TEMP_DIR/$NODE_ARCHIVE" "$NODE_SHA256"
  mkdir "$TEMP_DIR/node"
  tar -xzf "$TEMP_DIR/$NODE_ARCHIVE" -C "$TEMP_DIR/node" --strip-components=1
  mv "$TEMP_DIR/node" "$NODE_HOME"
fi

if [ -x "$UV_BIN" ]; then
  case "$($UV_BIN --version)" in
    "uv $UV_VERSION"|"uv $UV_VERSION ("*) ;;
    *) fail "uv existente em $UV_BIN tem versão inesperada; foi preservado." ;;
  esac
else
  UV_URL="https://github.com/astral-sh/uv/releases/download/$UV_VERSION/$UV_ARCHIVE"
  download_verified "$UV_URL" "$TEMP_DIR/$UV_ARCHIVE" "$UV_SHA256"
  mkdir "$TEMP_DIR/uv"
  tar -xzf "$TEMP_DIR/$UV_ARCHIVE" -C "$TEMP_DIR/uv" --strip-components=1
  [ -x "$TEMP_DIR/uv/uv" ] || fail "o pacote de uv não contém o executável esperado."
  cp "$TEMP_DIR/uv/uv" "$UV_BIN"
  chmod 755 "$UV_BIN"
fi

export UV_PYTHON_INSTALL_DIR="$RUNTIME_HOME/python"
export UV_PYTHON_BIN_DIR="$RUNTIME_BIN"
export UV_CACHE_DIR="$RUNTIME_HOME/cache"
if [ -x "$PYTHON_BIN" ]; then
  PYTHON_ACTUAL=$("$PYTHON_BIN" -c 'import platform; print(platform.python_version())')
  [ "$PYTHON_ACTUAL" = "$PYTHON_VERSION" ] || fail "Python existente tem versão inesperada; foi preservado."
else
  say "Instalando Python $PYTHON_VERSION em diretório local do usuário"
  clean_env \
    "UV_PYTHON_INSTALL_DIR=$UV_PYTHON_INSTALL_DIR" \
    "UV_PYTHON_BIN_DIR=$UV_PYTHON_BIN_DIR" \
    "UV_CACHE_DIR=$UV_CACHE_DIR" \
    "$UV_BIN" python install "$PYTHON_VERSION"
fi
[ -x "$PYTHON_BIN" ] || fail "uv não produziu $PYTHON_BIN."
PYTHON_ACTUAL=$("$PYTHON_BIN" -c 'import platform; print(platform.python_version())')
[ "$PYTHON_ACTUAL" = "$PYTHON_VERSION" ] || fail "a versão instalada de Python não corresponde à versão fixada."
"$PYTHON_BIN" -m venv "$TEMP_DIR/venv-check" || fail "Python não conseguiu criar um ambiente venv."

say "Node.js $NODE_VERSION validado em $NODE_HOME"
say "Python $PYTHON_VERSION com venv validado em $PYTHON_BIN"
if [ "$MODE" = "bootstrap-only" ]; then
  say "Runtimes preparados. Nenhum modelo foi baixado."
  exit 0
fi

PATH="$NODE_HOME/bin:$PATH"
export PATH
say "Iniciando o instalador de Libra e Whisper com o Python local fixado."
clean_env "$PYTHON_BIN" "$SCRIPT_DIR/tools/voice-setup-cli/install.py" all --confirm
