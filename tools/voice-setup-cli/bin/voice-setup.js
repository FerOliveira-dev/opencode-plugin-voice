#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const home = homedir()
const environment = Object.fromEntries(
  ["PATH", "HOME", "TMPDIR", "LANG"]
    .filter((key) => process.env[key])
    .map((key) => [key, process.env[key]]),
)

function pythonCandidates() {
  const versions = ["3.12", "3.11", "3.13"]
  const candidates = process.platform === "linux" ? versions.map((version) => `/usr/bin/python${version}`) :
    versions.map((version) => `/opt/homebrew/bin/python${version}`)
  for (const version of versions) {
    candidates.push(join(home, ".local/bin", `python${version}`))
    const uvRoot = join(home, ".local/share/uv/python")
    try {
      for (const entry of readdirSync(uvRoot).sort()) {
        if (entry.startsWith(`cpython-${version}`)) candidates.push(join(uvRoot, entry, "bin", `python${version}`))
      }
    } catch { /* uv is not installed. */ }
    const pyenvRoot = join(home, ".pyenv/versions")
    try {
      for (const entry of readdirSync(pyenvRoot).sort().reverse()) {
        if (entry.startsWith(version)) candidates.push(join(pyenvRoot, entry, "bin", `python${version}`))
      }
    } catch { /* pyenv is not installed. */ }
    candidates.push(`python${version}`)
  }
  if (process.platform === "darwin") candidates.push("/usr/bin/python3")
  candidates.push("python3")
  return [...new Set(candidates)]
}

function compatiblePython(candidate) {
  const result = spawnSync(candidate, ["-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"], {
    encoding: "utf8",
    env: environment,
    stdio: ["ignore", "pipe", "ignore"],
  })
  return result.status === 0 && ["3.11", "3.12", "3.13"].includes(result.stdout.trim())
}

if (process.argv.slice(2).some((argument) => argument === "--help" || argument === "-h")) {
  console.log("Usage: npx --yes --package=https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/voice-setup-v3/tools/voice-setup-cli/cli.tgz voice-setup --confirm")
  console.log("Prepares and validates both local voice models. Supports Apple Silicon macOS and Ubuntu/Linux with NVIDIA CUDA.")
  process.exit(0)
}

const supported = (process.platform === "darwin" && process.arch === "arm64") ||
  (process.platform === "linux" && ["x64", "arm64"].includes(process.arch))
if (!supported) {
  console.error("Plataforma não suportada. O setup aceita Mac Apple Silicon ou Linux x86_64/aarch64 com NVIDIA CUDA.")
  process.exit(1)
}

const python = pythonCandidates().find(compatiblePython)
if (!python) {
  console.error("Python 3.11, 3.12 ou 3.13 com suporte a venv não encontrado. Instale uma versão compatível e tente novamente.")
  process.exit(1)
}

const installer = fileURLToPath(new URL("../install.py", import.meta.url))
const child = spawn(python, [installer, "all", ...process.argv.slice(2)], {
  env: environment,
  stdio: "inherit",
})
child.once("error", (error) => {
  console.error(`Não foi possível iniciar o instalador Python: ${error.message}`)
  process.exitCode = 1
})
child.once("close", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0)
})
