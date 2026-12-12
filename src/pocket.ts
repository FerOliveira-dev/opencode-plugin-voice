import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { spawnOwned } from "./owned-process.ts"
import { appendFileSync, existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

interface PocketOptions {
  engine?: "libra"
  python?: string
  modelPath?: string
  script?: string
  timeoutMs?: number
  idleTimeoutMs?: number
  style?: string
  voice?: string
  lang?: string
  pace?: string
  seed?: number
  temperature?: number
  gap?: number
  warm?: boolean
  onAudio?: (pcm: Buffer) => void
}

interface Generation {
  resolve: (audio: Buffer) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  signal?: AbortSignal
  abort: () => void
  header: Buffer
  size?: number
  parts: Buffer[]
  bytes: number
  idleTimeoutMs: number
  onAudio?: (pcm: Buffer) => void
  streamedBytes?: number
}

interface Worker {
  child: ChildProcessWithoutNullStreams
  key: string
  closed: Promise<void>
  closing: boolean
  failure?: Error
  pending?: Generation
  idle?: ReturnType<typeof setTimeout>
  stderr: string
}

const MAX_AUDIO_BYTES = 128 * 1024 * 1024
const IDLE_TIMEOUT_MS = 3 * 60_000
interface PocketState {
  active?: Worker
  libraEnabled: boolean
  libraWarming?: Promise<void>
  owners: Set<symbol>
}

// Locations load separate module instances inside the same OpenCode service.
const stateKey = Symbol.for("opencode-to-speech.pocket-worker")
const shared = globalThis as typeof globalThis & { [stateKey]?: PocketState }
const state = shared[stateKey] ??= { libraEnabled: false, owners: new Set() }

function terminate(worker: Worker, error?: Error): Promise<void> {
  worker.failure ??= error
  worker.closing = true
  clearTimeout(worker.idle)
  worker.child.kill("SIGKILL")
  return worker.closed
}

export function stopPocket(): Promise<void> {
  state.libraEnabled = false
  return state.active ? terminate(state.active, new Error("Leitura interrompida ao encerrar o Pocket TTS.")) : Promise.resolve()
}

export function retainPocket(owner: symbol): void {
  state.owners.add(owner)
}

export function releasePocket(owner: symbol): Promise<void> {
  if (!state.owners.delete(owner) || state.owners.size) return Promise.resolve()
  return stopPocket()
}

function detach(worker: Worker): Generation | undefined {
  const pending = worker.pending
  if (!pending) return
  clearTimeout(pending.timer)
  pending.signal?.removeEventListener("abort", pending.abort)
  worker.pending = undefined
  return pending
}

function receive(worker: Worker, part: Buffer): void {
  if (worker.closing) return
  const pending = worker.pending
  if (!pending) { void terminate(worker, new Error("O Pocket TTS devolveu uma resposta inesperada.")); return }
  if (pending.onAudio) {
    receiveStream(worker, pending, part)
    return
  }
  if (pending.header.length < 4) {
    const needed = 4 - pending.header.length
    pending.header = Buffer.concat([pending.header, part.subarray(0, needed)])
    part = part.subarray(needed)
    if (pending.header.length < 4) return
    pending.size = pending.header.readUInt32LE(0)
    if (pending.size <= 44 || pending.size > MAX_AUDIO_BYTES) {
      void terminate(worker, new Error("O Pocket TTS devolveu um áudio inválido ou acima do limite de memória."))
      return
    }
  }
  pending.bytes += part.length
  if (pending.bytes > pending.size!) {
    void terminate(worker, new Error("O Pocket TTS devolveu um áudio inválido."))
    return
  }
  if (part.length) pending.parts.push(part)
  if (pending.bytes !== pending.size) return
  const audio = Buffer.concat(pending.parts, pending.bytes)
  if (audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE") {
    void terminate(worker, new Error("O Pocket TTS devolveu um áudio inválido."))
    return
  }
  detach(worker)
  if (pending.idleTimeoutMs > 0) {
    worker.idle = setTimeout(() => { void terminate(worker) }, pending.idleTimeoutMs)
    worker.idle.unref()
  }
  pending.resolve(audio)
}

function receiveStream(worker: Worker, pending: Generation, part: Buffer): void {
  while (part.length) {
    if (pending.size === undefined) {
      const needed = 4 - pending.header.length
      pending.header = Buffer.concat([pending.header, part.subarray(0, needed)])
      part = part.subarray(needed)
      if (pending.header.length < 4) return
      pending.size = pending.header.readUInt32LE(0)
      pending.header = Buffer.alloc(0)
      if (!pending.size) {
        if (!pending.streamedBytes || part.length) { void terminate(worker, new Error("Stream Libra inválido.")); return }
        detach(worker)
        pending.resolve(Buffer.alloc(0))
        return
      }
      if (pending.size % 2 || pending.size > MAX_AUDIO_BYTES || (pending.streamedBytes ?? 0) + pending.size > MAX_AUDIO_BYTES) {
        void terminate(worker, new Error("Stream Libra acima do limite ou inválido."))
        return
      }
    }
    const length = Math.min(part.length, pending.size - pending.bytes)
    pending.parts.push(part.subarray(0, length))
    pending.bytes += length
    part = part.subarray(length)
    if (pending.bytes !== pending.size) continue
    const audio = Buffer.concat(pending.parts, pending.bytes)
    pending.streamedBytes = (pending.streamedBytes ?? 0) + pending.bytes
    pending.parts = []
    pending.bytes = 0
    pending.size = undefined
    try { pending.onAudio!(audio) } catch (error) {
      void terminate(worker, error instanceof Error ? error : new Error("Falha no stream Libra."))
      return
    }
    if (worker.closing) return
  }
}

function startWorker(python: string, modelPath: string, script: string, key: string, engine?: PocketOptions["engine"]): Worker {
  const args = ["-u", script, "--model", modelPath]
  if (engine) args.push("--engine", engine)
  const name = "Libra TTS"
  const child = spawnOwned(python, args, {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      HOME: homedir(), PATH: engine ? `${process.env.PATH || "/usr/bin:/bin"}:/opt/homebrew/bin` : process.env.PATH, TMPDIR: process.env.TMPDIR,
      LANG: process.env.LANG || "en_US.UTF-8",
      HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1",
      PYTHONDONTWRITEBYTECODE: "1",
    },
  })
  let closed!: () => void
  const worker: Worker = { child, key, closed: new Promise<void>((resolve) => { closed = resolve }), closing: false, stderr: "" }
  child.stdout.on("data", (part: Buffer) => receive(worker, part))
  let diagnosticLine = ""
  child.stderr.on("data", (part: Buffer) => {
    worker.stderr = (worker.stderr + part.toString()).slice(-4000)
    diagnosticLine += part.toString()
    const lines = diagnosticLine.split("\n")
    diagnosticLine = lines.pop()!.slice(-4000)
    for (const line of lines) {
      if (!line.startsWith("VOICE_DIAGNOSTIC:")) continue
      try {
        appendFileSync(join(homedir(), ".local/share/opencode/log/libra-worker.log"), `${new Date().toISOString()} worker=${child.pid} ${line}\n`)
      } catch {
        // Diagnostics must not interrupt audio generation.
      }
    }
  })
  child.stdin.on("error", () => { void terminate(worker, new Error("Não foi possível enviar o texto ao Pocket TTS.")) })
  child.on("error", () => { worker.failure ??= new Error("Não foi possível iniciar o processo local do Pocket TTS.") })
  child.on("close", () => {
    clearTimeout(worker.idle)
    if (state.active === worker) state.active = undefined
    const pending = detach(worker)
    const detail = worker.stderr.split("\n").find((line) => /^(POCKET|VOICE)_ERROR:/.test(line))
    pending?.reject(worker.failure ?? new Error(detail?.replace(/^(POCKET|VOICE)_ERROR:/, `${name}:`) || `O ${name} local não conseguiu gerar o áudio.`))
    closed()
  })
  return worker
}

export async function synthesizePocket(
  chunks: string[],
  signal?: AbortSignal,
  options: PocketOptions = {},
): Promise<Buffer> {
  signal?.throwIfAborted()
  if (options.warm && !state.libraEnabled) throw new Error("O Libra TTS foi desativado durante a pré-carga.")
  if (options.engine === "libra" && !options.warm && state.libraWarming) {
    await state.libraWarming
    signal?.throwIfAborted()
  }
  if (!options.warm && (!chunks.length || !chunks.some((text) => text.trim()))) throw new Error("Não há texto para ler.")
  const base = join(homedir(), ".local/share/opencode/voice-models/libra-tts")
  const engine = "libra"
  const name = "Libra TTS"
  const python = options.python || join(base, ".venv/bin/python")
  const modelPath = options.modelPath || join(base, "model")
  const script = options.script || fileURLToPath(new URL("../tools/libra-local/synthesize.py", import.meta.url))
  if ((python.includes("/") && !existsSync(python)) || !existsSync(script)) throw new Error(`O ambiente local do ${name} não foi encontrado.`)
  const files = ["config.json", "model.safetensors", "codec.safetensors", "tokenizer.json", "frontend/en_lexicon.tsv", "frontend/en_acronyms.txt", "frontend/zh_rare_tokens.json"]
  for (const file of files) {
    if (!existsSync(join(modelPath, file))) throw new Error(`Arquivo local do ${name} ausente: ${file}`)
  }
  const key = JSON.stringify([python, modelPath, script, engine])
  if (state.active?.closing) {
    await state.active.closed
    return synthesizePocket(chunks, signal, options)
  }
  if (state.active?.pending) throw new Error("O Pocket TTS já está gerando outra leitura. Tente novamente.")
  if (state.active && state.active.key !== key) {
    await terminate(state.active)
    return synthesizePocket(chunks, signal, options)
  }
  const worker = state.active ??= startWorker(python, modelPath, script, key, engine)
  clearTimeout(worker.idle)
  worker.stderr = ""
  return new Promise<Buffer>((resolve, reject) => {
    const abort = () => {
      void terminate(worker, new Error("Leitura cancelada.")).then(() => {
        if (state.libraEnabled && engine === "libra") void warmLibra(undefined, options).catch(() => {})
      })
    }
    const timer = setTimeout(() => { void terminate(worker, new Error("O Pocket TTS demorou demais para gerar o áudio. Tente novamente.")) },
      options.timeoutMs ?? Math.min(600_000, 60_000 + chunks.length * 20_000))
    worker.pending = {
      resolve, reject, timer, signal, abort, header: Buffer.alloc(0), parts: [], bytes: 0,
      idleTimeoutMs: options.idleTimeoutMs ?? (engine === "libra" ? 0 : IDLE_TIMEOUT_MS),
      onAudio: options.onAudio,
    }
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) { abort(); return }
    worker.child.stdin.write(JSON.stringify({ chunks, ...(options.engine === "libra" ? { voice: options.voice || "aliya", style: options.style || "", lang: options.lang ?? "pt", pace: options.pace || "", seed: options.seed ?? 0, temperature: options.temperature ?? 0.5, gap: options.gap ?? 0.3, warm: options.warm || false, stream: Boolean(options.onAudio) } : {}) }) + "\n")
  })
}

export function warmLibra(owner?: symbol, options: PocketOptions = {}): Promise<void> {
  if (owner) state.owners.add(owner)
  state.libraEnabled = true
  if (state.libraWarming) return state.libraWarming
  if (state.active && !state.active.closing && state.active.key.includes('"libra"')) return Promise.resolve()
  state.libraWarming = synthesizePocket([], undefined, { ...options, onAudio: undefined, engine: "libra", warm: true })
    .then(() => {}).finally(() => { state.libraWarming = undefined })
  return state.libraWarming
}
