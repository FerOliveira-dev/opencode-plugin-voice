import { spawn } from "node:child_process"
import { spawnOwned } from "./owned-process.ts"
import { randomUUID } from "node:crypto"
import { request } from "node:http"
import { mkdtempSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import type { SttSettings } from "./settings"

const model = join(homedir(), ".local/share/opencode/voice-models/whisper-cpp/ggml-large-v3-turbo-q5_0.bin")
const executable = process.platform === "darwin" && process.arch === "arm64"
  ? join(homedir(), ".local/share/opencode/voice-models/whisper-cpp/bin/whisper-server") : "whisper-server"
const endpoint = "/v1/audio/transcriptions"

const workerKey = Symbol.for("nakamura-voice.whisper-worker")
const shared = globalThis as typeof globalThis & { [workerKey]?: ReturnType<typeof start> }

function start() {
  // macOS limits Unix socket paths to 103 bytes. mkdtemp makes this directory private.
  const directory = mkdtempSync("/tmp/nk-whisper-")
  const socket = join(directory, "asr.sock")
  const child = spawnOwned(executable, ["-m", model, "--host", socket, "--inference-path", endpoint], { stdio: "pipe" })
  child.stdout.resume()
  child.stderr.resume()
  const lifetime = new AbortController()
  const closed = new Promise<void>((resolve) => {
    child.once("error", () => lifetime.abort(new Error(`Não foi possível iniciar ${executable}.`)))
    child.once("close", () => {
      lifetime.abort(new Error("O Whisper local encerrou. Verifique a instalação e os pesos do modelo."))
      if (shared[workerKey]?.child === child) delete shared[workerKey]
      try { rmSync(directory, { recursive: true, force: true }) } catch { /* The worker has already exited. */ }
      resolve()
    })
  })
  const ready = (async () => {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(35_000)])
    try {
      while (!signal.aborted) {
        const health = await call(socket, "/health", signal).catch(() => undefined)
        if (health?.status === 200) return
        await delay(150, undefined, { signal })
      }
      signal.throwIfAborted()
    } catch {
      child.kill("SIGKILL")
      throw lifetime.signal.reason ?? new Error("O Whisper local não ficou pronto a tempo.")
    }
  })()
  return { child, socket, lifetime, ready, closed }
}

function call(socketPath: string, path: string, signal: AbortSignal, body?: Buffer, type?: string) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const outgoing = request({ socketPath, path, signal, method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": type!, "Content-Length": body.length } : undefined,
    }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("error", reject)
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }))
    })
    outgoing.on("error", reject)
    outgoing.end(body)
  })
}

export async function warmWhisper(): Promise<void> {
  await (shared[workerKey] ??= start()).ready
}

export async function stopWhisper(): Promise<void> {
  const current = shared[workerKey]
  if (!current) return
  current.child.kill("SIGKILL")
  await current.closed
}

export async function transcribeWhisper(audio: Buffer, settings: SttSettings, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const current = shared[workerKey] ??= start()
  await current.ready
  const requestSignal = AbortSignal.any([current.lifetime.signal, AbortSignal.timeout(43_000), ...(signal ? [signal] : [])])
  requestSignal.throwIfAborted()
  const boundary = `voice-${randomUUID()}`
  const fields = [["language", settings.language.trim() || "auto"]]
  if (settings.prompt.trim()) fields.push(["prompt", settings.prompt.trim()])
  if (settings.temperature > 0) fields.push(["temperature", String(settings.temperature)])
  const body = Buffer.concat([
    ...fields.map(([name, value]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    audio,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const result = await call(current.socket, endpoint, requestSignal, body, `multipart/form-data; boundary=${boundary}`)
  if (result.status !== 200) throw new Error(`Whisper local: HTTP ${result.status} ao transcrever.`)
  const payload = JSON.parse(result.text) as { text?: unknown }
  if (typeof payload.text !== "string") throw new Error("O Whisper local devolveu uma transcrição inválida.")
  return payload.text.trim()
}
