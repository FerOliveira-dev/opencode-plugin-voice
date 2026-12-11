import { spawn } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export type SetupComponent = "libra" | "whisper"
export interface SetupStatus { running: boolean; component: string; message: string; supported: boolean; libraReady: boolean; whisperReady: boolean }
let current = { running: false, component: "", message: "Nenhuma instalação iniciada." }

/** Ordered interpreter candidates. Versioned system interpreters come first, then user-local uv/pyenv installs, and the bare system python stays last so it is only used when nothing compatible was found. */
export function pythonCandidates(home: string, platform: string): string[] {
  if (platform !== "linux") return ["/opt/homebrew/bin/python3.12", "/opt/homebrew/bin/python3.11", "/opt/homebrew/bin/python3.13", "/usr/bin/python3"]
  const candidates = ["/usr/bin/python3.12", "/usr/bin/python3.11", "/usr/bin/python3.13"]
  for (const version of ["3.12", "3.11", "3.13"]) {
    candidates.push(join(home, ".local/bin", `python${version}`))
    const uvRoot = join(home, ".local/share/uv/python")
    try {
      for (const entry of readdirSync(uvRoot).sort()) {
        if (entry.startsWith(`cpython-${version}`)) candidates.push(join(uvRoot, entry, "bin", `python${version}`))
      }
    } catch { /* uv directory does not exist. */ }
    const pyenvRoot = join(home, ".pyenv/versions")
    try {
      for (const entry of readdirSync(pyenvRoot).sort().reverse()) {
        if (entry.startsWith(version)) candidates.push(join(pyenvRoot, entry, "bin", `python${version}`))
      }
    } catch { /* pyenv directory does not exist. */ }
  }
  candidates.push("/usr/bin/python3")
  return candidates
}

/** Standard CUDA Toolkit locations. Desktop-launched services do not inherit the shell PATH, so nvcc must be found without it. */
export function cudaCandidates(home: string, platform: string): string[] {
  if (platform !== "linux") return []
  const candidates = ["/usr/local/cuda/bin", "/opt/cuda/bin"]
  try {
    for (const entry of readdirSync("/usr/local").sort().reverse()) {
      if (/^cuda-\d/.test(entry)) candidates.push(join("/usr/local", entry, "bin"))
    }
  } catch { /* /usr/local is unreadable. */ }
  return candidates
}

/** Prepends CUDA Toolkit directories that contain nvcc to the child PATH; Linux services do not inherit the shell PATH. */
export function setupPath(path: string, home: string, platform: string, exists: (file: string) => boolean): string {
  if (platform !== "linux") return path
  const toolkit = cudaCandidates(home, platform).filter((directory) => exists(join(directory, "nvcc")) && !path.split(":").includes(directory))
  return toolkit.length ? [...toolkit, path].join(":") : path
}

export function setupStatus(): SetupStatus {
  const base = join(homedir(), ".local/share/opencode/voice-models")
  return {
    ...current,
    supported: (process.platform === "darwin" && process.arch === "arm64") || (process.platform === "linux" && ["x64", "arm64"].includes(process.arch)),
    libraReady: ["libra-tts/.venv/bin/python", "libra-tts/source/libra_tts/api.py", "libra-tts/model/config.json", "libra-tts/model/model.safetensors", "libra-tts/model/codec.safetensors", "libra-tts/model/tokenizer.json", "libra-tts/model/frontend/en_lexicon.tsv"].every((path) => existsSync(join(base, path))),
    whisperReady: existsSync(join(base, "whisper-cpp/bin/whisper-server")) && existsSync(join(base, "whisper-cpp/ggml-large-v3-turbo-q5_0.bin")),
  }
}

export function startSetup(component: SetupComponent, confirmed: boolean): SetupStatus {
  if (!confirmed) throw new Error("Confirme os downloads e a instalação antes de continuar.")
  if (!["libra", "whisper"].includes(component)) throw new Error("Componente inválido.")
  if (!setupStatus().supported) throw new Error("Esta preparação requer Mac Apple Silicon ou Linux com NVIDIA/CUDA.")
  if (current.running) throw new Error("Já existe uma preparação em andamento.")
  current = { running: true, component, message: "Iniciando preparação; aguarde." }
  const script = fileURLToPath(new URL("../tools/local-setup/install.py", import.meta.url))
  const python = pythonCandidates(homedir(), process.platform).find(existsSync) ?? "python3"
  const environment = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap((key) => process.env[key] ? [[key, process.env[key]!]] : []))
  if (process.platform === "linux") {
    environment.PATH = setupPath(environment.PATH || "/usr/bin:/bin", homedir(), process.platform, existsSync)
  }
  const child = spawn(python, ["-u", script, component, "--confirm"], { env: environment, stdio: ["ignore", "pipe", "ignore"] })
  let buffer = ""
  const timer = setTimeout(() => { current.message = "Tempo limite de preparação atingido; os downloads parciais foram preservados."; child.kill("SIGTERM") }, 120 * 60 * 1000)
  child.stdout.on("data", (part: Buffer) => {
    buffer += part.toString()
    if (buffer.length > 16384) buffer = buffer.slice(-16384)
    let newline: number
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
      try { const parsed = JSON.parse(line) as { message?: unknown }; if (typeof parsed.message === "string") current.message = parsed.message.slice(0, 1000) } catch { /* Ignore non-protocol output. */ }
    }
  })
  child.once("error", () => { clearTimeout(timer); current = { ...current, running: false, message: "Não foi possível iniciar Python; verifique a instalação." } })
  child.once("close", (code) => { clearTimeout(timer); current = { ...current, running: false, message: code === 0 ? "Preparação concluída. Os arquivos estão disponíveis; selecione o componente para usar." : current.message === "Iniciando preparação; aguarde." ? "Preparação falhou. Verifique Python e os pré-requisitos." : current.message } })
  return setupStatus()
}
