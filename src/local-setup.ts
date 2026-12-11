import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export type SetupComponent = "libra" | "whisper"
export interface SetupStatus { running: boolean; component: string; message: string; supported: boolean; libraReady: boolean; whisperReady: boolean }
let current = { running: false, component: "", message: "Nenhuma instalação iniciada." }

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
  const python = (process.platform === "linux" ? ["/usr/bin/python3.12", "/usr/bin/python3.11", "/usr/bin/python3.13", "/usr/bin/python3"] : ["/opt/homebrew/bin/python3.12", "/opt/homebrew/bin/python3.11", "/opt/homebrew/bin/python3.13", "/usr/bin/python3"]).find(existsSync) ?? "python3"
  const environment = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap((key) => process.env[key] ? [[key, process.env[key]!]] : []))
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
