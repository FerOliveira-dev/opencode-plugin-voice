// Sonda de validação real em CUDA (não faz parte do npm test).
// Executa o código real do plugin (pocket.ts/whisper.ts) contra o runtime instalado
// (~/.local/share/opencode/voice-models). Requer VRAM livre: pare o llama-server antes.
// Uso: node --experimental-strip-types tests/cuda-e2e.mjs
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { synthesizePocket, stopPocket } from "../src/pocket.ts"
import { transcribeWhisper, stopWhisper } from "../src/whisper.ts"
import { whisperRuntime } from "../src/whisper-runtime.ts"

const LOG = "/tmp/opencode/cuda-e2e-probe.log"
const LIBRA_DIAGNOSTIC = join(homedir(), ".local/share/opencode/log/libra-worker.log")
function whisperAvailable() {
  try { return existsSync(whisperRuntime(join(homedir(), ".local/share/opencode/voice-models/whisper-cpp")).executable) }
  catch { return false }
}
const WHISPER_MODEL = join(homedir(), ".local/share/opencode/voice-models/whisper-cpp/ggml-large-v3-turbo-q5_0.bin")
const options = { timeoutMs: 600_000 }

function report(message) {
  const line = `[${new Date().toISOString()}] ${message}`
  console.log(line)
  try { appendFileSync(LOG, line + "\n") } catch { /* Console only. */ }
}

function gpus() {
  try { return execFileSync("nvidia-smi", ["--query-gpu=index,memory.used,memory.free", "--format=csv,noheader"]).toString().trim().replaceAll("\n", " | ") }
  catch (error) { return `nvidia-smi falhou: ${error.message}` }
}

function libraWorkers() {
  try { return Number(execFileSync("pgrep", ["-fc", "libra-local/synthesize.py"]).toString().trim().split("\n").filter(Boolean).length) }
  catch { return 0 }
}

function lastDiagnostics() {
  try {
    const lines = readFileSync(LIBRA_DIAGNOSTIC, "utf8").trim().split("\n")
    return lines.slice(-3).join(" ;; ")
  } catch { return "sem diagnóstico" }
}

async function main() {
  assert.ok(existsSync(join(homedir(), ".local/share/opencode/voice-models/libra-tts/.venv/bin/python")), "Runtime Libra ausente; execute a preparação primeiro.")
  report(`=== Sonda CUDA real === GPU antes: ${gpus()}`)

  report(`1. Síntese não-stream (carga do modelo incluída)… processos synthesize.py=${libraWorkers()}`)
  const firstStarted = Date.now()
  const first = await synthesizePocket(["Olá! Este é um teste real do Libra TTS em CUDA no Ubuntu."], undefined, options)
  assert.equal(first.toString("ascii", 0, 4), "RIFF", "A saída não é WAV RIFF")
  report(`   OK: ${first.length} bytes, ${((Date.now() - firstStarted) / 1000).toFixed(1)}s, sample rate ${first.readUInt32LE(24)} Hz, processos=${libraWorkers()}`)
  assert.equal(libraWorkers(), 1, "Esperava exatamente um worker residente")

  const secondStarted = Date.now()
  const second = await synthesizePocket(["Segunda leitura para provar que a instância residente foi reutilizada."], undefined, options)
  report(`2. Reutilização do worker: ${second.length} bytes em ${((Date.now() - secondStarted) / 1000).toFixed(1)}s, processos=${libraWorkers()}`)
  assert.ok(second.length > 44)
  assert.equal(libraWorkers(), 1, "O worker deve ser reutilizado, não duplicado")

  const streamChunks = []
  let firstChunkMs = 0
  const streamStarted = Date.now()
  await synthesizePocket(["Terceira leitura, agora em streaming com blocos PCM incrementais para reproduzir enquanto gera."], undefined, {
    ...options,
    onAudio: (pcm) => { if (!firstChunkMs) firstChunkMs = Date.now() - streamStarted; streamChunks.push(pcm.length) },
  })
  const streamBytes = streamChunks.reduce((total, size) => total + size, 0)
  report(`3. Streaming: ${streamChunks.length} blocos, primeiro bloco em ${firstChunkMs}ms, ${streamBytes} bytes PCM em ${((Date.now() - streamStarted) / 1000).toFixed(1)}s`)
  assert.ok(streamChunks.length >= 2, "Esperava vários blocos PCM incrementais")
  assert.ok(firstChunkMs > 0 && firstChunkMs < Date.now() - streamStarted, "Primeiro bloco deveria chegar antes do fim")

  const controller = new AbortController()
  let received = 0
  await synthesizePocket(["Quarta leitura longa o suficiente para o cancelamento chegar no meio da geração incremental de áudio. ".repeat(4)], controller.signal, {
    ...options,
    onAudio: (pcm) => { received += pcm.length; if (received > 40_000) controller.abort() },
  }).then(() => report("4. Cancelamento: a geração terminou antes do abort (texto curto?)"), (error) => report(`4. Cancelamento: interrompida (${error.message}) com ${received} bytes recebidos`))
  const afterCancel = await synthesizePocket(["Após o cancelamento, a síntese continua funcionando."], undefined, options)
  report(`4b. Pós-cancelamento: ${afterCancel.length} bytes, processos=${libraWorkers()}`)
  assert.ok(afterCancel.length > 44)
  report(`   Diagnósticos do worker: ${lastDiagnostics()}`)

  const deadline = Date.now() + 30 * 60_000
  while ((!whisperAvailable() || !existsSync(WHISPER_MODEL)) && Date.now() < deadline) {
    report("5. Aguardando whisper-server/pesos (preparação do Whisper em andamento)…")
    await delay(30_000)
  }
  if (whisperAvailable() && existsSync(WHISPER_MODEL)) {
    report(`5. Whisper loopback TTS→STT (áudio do teste 2)… GPU: ${gpus()}`)
    const whisperStarted = Date.now()
    const transcript = await transcribeWhisper(second, { language: "pt", prompt: "", temperature: 0 })
    report(`   Transcrição: "${transcript}" (${((Date.now() - whisperStarted) / 1000).toFixed(1)}s)`)
    report(`   GPU depois: ${gpus()}`)
    await stopWhisper()
  } else {
    report("5. Whisper ainda indisponível dentro da janela; transcrição não testada.")
  }

  await stopPocket()
  await delay(1000)
  report(`6. Limpeza: processos synthesize.py=${libraWorkers()} (esperado 0 após stop)`)
  assert.equal(libraWorkers(), 0, "Workers órfãos após stopPocket")
  report("=== Fim da sonda ===")
}

main().catch(async (error) => {
  report(`FALHA: ${error instanceof Error ? `${error.message}\n${error.stack}` : String(error)}`)
  try { await stopPocket(); await stopWhisper() } catch { /* Best effort. */ }
  process.exitCode = 1
})
