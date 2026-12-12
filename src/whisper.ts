import { spawnOwned } from "./owned-process.ts"
import { randomUUID } from "node:crypto"
import { request } from "node:http"
import { mkdtempSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { createServer } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
import { whisperRuntime } from "./whisper-runtime.ts"
import type { SttSettings } from "./settings"

const model = join(homedir(), ".local/share/opencode/voice-models/whisper-cpp/ggml-large-v3-turbo-q5_0.bin")
const root = join(homedir(), ".local/share/opencode/voice-models/whisper-cpp")
const endpoint = "/v1/audio/transcriptions"

const workerKey = Symbol.for("opencode-to-speech.whisper-worker.v2")
const shared = globalThis as typeof globalThis & { [workerKey]?: ReturnType<typeof start> }

async function localPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const reservation = createServer()
    reservation.once("error", reject)
    reservation.listen(0, "127.0.0.1", () => {
      const address = reservation.address()
      if (!address || typeof address === "string") { reservation.close(); reject(new Error("Não foi possível reservar uma porta local.")); return }
      reservation.close((error) => error ? reject(error) : resolve(address.port))
    })
  })
}

async function start() {
  const runtime = whisperRuntime(root)
  const port = runtime.transport === "tcp" ? await localPort() : undefined
  const prefix = runtime.transport === "tcp" ? `/${randomUUID()}` : ""
  // macOS limits Unix socket paths to 103 bytes. mkdtemp makes this directory private.
  const directory = mkdtempSync("/tmp/nk-whisper-")
  const socket = join(directory, "asr.sock")
  const address = port ? { hostname: "127.0.0.1", port } : { socketPath: socket }
  const args = port ? ["--host", "127.0.0.1", "--port", String(port), "--request-path", prefix] : ["--host", socket]
  // Never serve files from the user's current project or forward shell credentials.
  const env = Object.fromEntries(["HOME", "PATH", "LANG", "TMPDIR"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]))
  let child: ReturnType<typeof spawnOwned>
  try {
    child = spawnOwned(runtime.executable, ["-m", model, ...args, "--inference-path", endpoint, "--public", directory], { stdio: "pipe", cwd: directory, env })
  } catch (error) {
    rmSync(directory, { recursive: true, force: true })
    throw error
  }
  child.stdout.resume()
  child.stderr.resume()
  const lifetime = new AbortController()
  const closed = new Promise<void>((resolve) => {
    child.once("error", () => lifetime.abort(new Error("Não foi possível iniciar o Whisper local. Execute o setup novamente.")))
    child.once("close", () => {
      lifetime.abort(new Error("O Whisper local encerrou. Verifique a instalação e os pesos do modelo."))
      try { rmSync(directory, { recursive: true, force: true }) } catch { /* The worker has already exited. */ }
      resolve()
    })
  })
  const ready = (async () => {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(35_000)])
    try {
      while (!signal.aborted) {
        const health = await call(address, prefix + "/health", signal).catch(() => undefined)
        if (health?.status === 200) return
        await delay(150, undefined, { signal })
      }
      signal.throwIfAborted()
    } catch {
      child.kill("SIGKILL")
      throw lifetime.signal.reason ?? new Error("O Whisper local não ficou pronto a tempo.")
    }
  })()
  void ready.catch(() => {})
  return { child, address, prefix, lifetime, ready, closed }
}

function worker() {
  if (shared[workerKey]) return shared[workerKey]!
  const pending = start()
  shared[workerKey] = pending
  const clear = () => { if (shared[workerKey] === pending) delete shared[workerKey] }
  void pending.then((current) => current.closed.then(clear), clear)
  return pending
}

function call(address: { socketPath: string } | { hostname: string; port: number }, path: string, signal: AbortSignal, body?: Buffer, type?: string) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const outgoing = request({ ...address, path, signal, method: body ? "POST" : "GET",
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
  await (await worker()).ready
}

export async function stopWhisper(): Promise<void> {
  const pending = shared[workerKey]
  if (!pending) return
  const current = await pending.catch(() => undefined)
  if (!current) return
  current.child.kill("SIGKILL")
  await current.closed
}

export async function transcribeWhisper(audio: Buffer, settings: SttSettings, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const current = await worker()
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
  const result = await call(current.address, current.prefix + endpoint, requestSignal, body, `multipart/form-data; boundary=${boundary}`)
  if (result.status !== 200) throw new Error(`Whisper local: HTTP ${result.status} ao transcrever.`)
  const payload = JSON.parse(result.text) as { text?: unknown }
  if (typeof payload.text !== "string") throw new Error("O Whisper local devolveu uma transcrição inválida.")
  return payload.text.trim()
}
