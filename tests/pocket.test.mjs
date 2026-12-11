import assert from "node:assert/strict"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { synthesizePocket, stopPocket, warmLibra, releasePocket } from "../src/pocket.ts"

async function fixture(run) {
  const modelPath = await mkdtemp(join(tmpdir(), "pocket-test-"))
  await mkdir(join(modelPath, "frontend"))
  for (const file of ["config.json", "model.safetensors", "tokenizer.json", "codec.safetensors", "frontend/en_lexicon.tsv", "frontend/en_acronyms.txt", "frontend/zh_rare_tokens.json"]) await writeFile(join(modelPath, file), "synthetic")
  const options = { python: process.env.TEST_PYTHON || "python3", modelPath, script: fileURLToPath(new URL("./fixtures/pocket-worker.py", import.meta.url)), timeoutMs: 2000, idleTimeoutMs: 5000 }
  try { await run(options) } finally { await stopPocket(); await rm(modelPath, { recursive: true, force: true }) }
}

async function assertExited(modelPath) {
  const pid = Number(await readFile(join(modelPath, "worker.pid"), "utf8"))
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" })
}

test("Libra reuses one offline, credential-free worker for successive WAVs", () => fixture(async (options) => {
  const audio = await synthesizePocket(["Olá, mundo."], undefined, options)
  assert.equal(audio.toString("ascii", 0, 4), "RIFF")
  assert.equal(audio.readUInt32LE(24), 24000)
  const pid = Number(await readFile(join(options.modelPath, "worker.pid"), "utf8"))
  process.kill(pid, 0)
  assert.ok((await synthesizePocket(["Segunda leitura."], undefined, options)).length > 44)
  assert.equal(Number(await readFile(join(options.modelPath, "worker.pid"), "utf8")), pid)
  await stopPocket()
  await assertExited(options.modelPath)
}))

test("Libra validates its complete local assets and reuses the offline worker", () => fixture(async (options) => {
  await mkdir(join(options.modelPath, "frontend"), { recursive: true })
  for (const file of ["config.json", "codec.safetensors", "frontend/en_lexicon.tsv", "frontend/en_acronyms.txt", "frontend/zh_rare_tokens.json"]) {
    await writeFile(join(options.modelPath, file), "synthetic")
  }
  const settings = { ...options, engine: "libra", style: "cheerful" }
  assert.equal((await synthesizePocket(["Nina."], undefined, settings)).readUInt32LE(24), 24000)
  const pid = await readFile(join(options.modelPath, "worker.pid"), "utf8")
  assert.equal(await readFile(join(options.modelPath, "style.txt"), "utf8"), "cheerful")
  assert.equal(await readFile(join(options.modelPath, "voice.txt"), "utf8"), "aliya")
  await synthesizePocket(["Segunda leitura."], undefined, { ...settings, voice: "aliya", style: "documentary" })
  assert.equal(await readFile(join(options.modelPath, "voice.txt"), "utf8"), "aliya")
  assert.equal(await readFile(join(options.modelPath, "style.txt"), "utf8"), "documentary")
  assert.equal(await readFile(join(options.modelPath, "worker.pid"), "utf8"), pid)
  await delay(150)
  process.kill(Number(pid), 0)
  await rm(join(options.modelPath, "codec.safetensors"))
  await assert.rejects(synthesizePocket(["Sem codec."], undefined, settings), /Libra TTS ausente: codec/)
}))

async function libraFixture(run) {
  return fixture(async (options) => {
    await mkdir(join(options.modelPath, "frontend"), { recursive: true })
    for (const file of ["config.json", "codec.safetensors", "frontend/en_lexicon.tsv", "frontend/en_acronyms.txt", "frontend/zh_rare_tokens.json"]) {
      await writeFile(join(options.modelPath, file), "synthetic")
    }
    await run({ ...options, engine: "libra", idleTimeoutMs: 0 })
  })
}

test("separate location modules share Libra prewarm, worker and owner lifetime", () => libraFixture(async (options) => {
  const other = await import("../src/pocket.ts?second-location")
  const firstOwner = Symbol("first")
  const secondOwner = Symbol("second")
  try {
    const firstWarm = warmLibra(firstOwner, options)
    assert.equal(other.warmLibra(secondOwner, options), firstWarm)
    const audio = await other.synthesizePocket(["after prewarm"], undefined, options)
    assert.equal(audio.toString("ascii", 0, 4), "RIFF")
    const pid = await readFile(join(options.modelPath, "worker.pid"), "utf8")
    await releasePocket(firstOwner)
    await delay(150)
    process.kill(Number(pid), 0)
    await synthesizePocket(["same model"], undefined, options)
    assert.equal(await readFile(join(options.modelPath, "worker.pid"), "utf8"), pid)
    await other.releasePocket(secondOwner)
    await assertExited(options.modelPath)
  } finally {
    await releasePocket(firstOwner)
    await other.releasePocket(secondOwner)
  }
}))

test("global disable stops the shared Libra worker even with multiple locations", () => libraFixture(async (options) => {
  const other = await import("../src/pocket.ts?disable-location")
  const owner = Symbol("active")
  try {
    await warmLibra(owner, options)
    await other.stopPocket()
    await assertExited(options.modelPath)
  } finally { await releasePocket(owner) }
}))

test("Libra streams PCM before completion, then reuses the resident worker", () => libraFixture(async (options) => {
  const chunks = []
  let completed = false
  await synthesizePocket(["one complete text"], undefined, { ...options, onAudio: (pcm) => {
    assert.equal(completed, false)
    chunks.push(pcm)
  } })
  completed = true
  assert.equal(chunks.length, 2)
  assert.equal(Buffer.concat(chunks).length, 4800)
  const pid = await readFile(join(options.modelPath, "worker.pid"), "utf8")
  await synthesizePocket(["buffered replay"], undefined, options)
  assert.equal(await readFile(join(options.modelPath, "worker.pid"), "utf8"), pid)
}))

test("Libra forwards every synthesis parameter in buffered and streaming requests", () => libraFixture(async (options) => {
  for (const stream of [false, true]) {
    await synthesizePocket(["parameter test"], undefined, { ...options, voice: "omar", lang: "en", style: "calm", pace: "slow", seed: 42, temperature: 0.7, gap: 0.6, ...(stream ? { onAudio: () => {} } : {}) })
    const request = JSON.parse(await readFile(join(options.modelPath, "request.json"), "utf8"))
    for (const [key, value] of Object.entries({ voice: "omar", lang: "en", style: "calm", pace: "slow", seed: 42, temperature: 0.7, gap: 0.6, stream })) assert.equal(request[key], value)
  }
}))

test("cancelled Libra generation replaces the shared worker only while enabled", () => libraFixture(async (options) => {
  const owner = Symbol("cancel")
  try {
    await warmLibra(owner, options)
    const original = await readFile(join(options.modelPath, "worker.pid"), "utf8")
    const controller = new AbortController()
    const pending = synthesizePocket(["hang"], controller.signal, options)
    controller.abort()
    await assert.rejects(pending, /cancelada/)
    await warmLibra(owner, options)
    assert.notEqual(await readFile(join(options.modelPath, "worker.pid"), "utf8"), original)
    await stopPocket()
    await assertExited(options.modelPath)
  } finally { await releasePocket(owner) }
}))

test("invalid streamed frames retire the worker and allow retry", () => libraFixture(async (options) => {
  await assert.rejects(synthesizePocket(["invalid-stream"], undefined, { ...options, onAudio: () => {} }), /inválido/)
  await assertExited(options.modelPath)
  await synthesizePocket(["retry-stream"], undefined, { ...options, onAudio: () => {} })
}))

test("cancellation after first PCM frame never delivers later audio", () => libraFixture(async (options) => {
  const controller = new AbortController()
  let received = 0
  await assert.rejects(synthesizePocket(["hang-stream"], controller.signal, { ...options, onAudio: () => {
    received++
    controller.abort()
  } }), /cancelada/)
  assert.equal(received, 1)
  await assertExited(options.modelPath)
}))

test("worker failures and invalid output are explicit, without online fallback", () => fixture(async (options) => {
  await assert.rejects(synthesizePocket(["fail"], undefined, options), /falha sintética/)
  await assertExited(options.modelPath)
  await assert.rejects(synthesizePocket(["invalid"], undefined, options), /áudio inválido/)
  await assertExited(options.modelPath)
}))

test("deadline kills and reaps a stuck worker, allowing retry", () => fixture(async (options) => {
  await assert.rejects(synthesizePocket(["hang"], undefined, { ...options, timeoutMs: 300 }), /demorou demais/)
  await assertExited(options.modelPath)
  assert.ok((await synthesizePocket(["retry"], undefined, options)).length > 44)
}))

test("cancelling generation releases the model process", () => fixture(async (options) => {
  const controller = new AbortController()
  const pending = synthesizePocket(["hang"], controller.signal, options)
  const timer = setTimeout(() => controller.abort(), 300)
  try { await assert.rejects(pending, /cancelada/) } finally { clearTimeout(timer) }
  await assertExited(options.modelPath)
}))

test("unloading the plugin stops an active model process", () => fixture(async (options) => {
  const pending = synthesizePocket(["hang"], undefined, options)
  const timer = setTimeout(() => { void stopPocket() }, 300)
  try { await assert.rejects(pending, /interrompida/) } finally { clearTimeout(timer) }
  await assertExited(options.modelPath)
}))

test("idle expiry reaps the worker, then a later request loads a new one", () => fixture(async (options) => {
  await synthesizePocket(["first"], undefined, { ...options, idleTimeoutMs: 50 })
  const first = Number(await readFile(join(options.modelPath, "worker.pid"), "utf8"))
  await delay(150)
  await assertExited(options.modelPath)
  await synthesizePocket(["second"], undefined, options)
  assert.notEqual(Number(await readFile(join(options.modelPath, "worker.pid"), "utf8")), first)
}))

test("idle deadline restarts after each use and never interrupts active generation", () => fixture(async (options) => {
  await synthesizePocket(["first"], undefined, { ...options, idleTimeoutMs: 100 })
  const pid = Number(await readFile(join(options.modelPath, "worker.pid"), "utf8"))
  await synthesizePocket(["slow"], undefined, { ...options, idleTimeoutMs: 200 })
  await delay(125)
  process.kill(pid, 0)
  await delay(175)
  await assertExited(options.modelPath)
}))

test("an abort after delivery does not unload the now-idle worker", () => fixture(async (options) => {
  const controller = new AbortController()
  await synthesizePocket(["first"], controller.signal, options)
  const pid = Number(await readFile(join(options.modelPath, "worker.pid"), "utf8"))
  controller.abort()
  await synthesizePocket(["second"], undefined, options)
  assert.equal(Number(await readFile(join(options.modelPath, "worker.pid"), "utf8")), pid)
}))

test("accepts fragmented frames and rejects oversized, truncated or missing output", () => fixture(async (options) => {
  assert.ok((await synthesizePocket(["fragmented"], undefined, options)).length > 44)
  for (const mode of ["oversized", "truncated", "exit"]) {
    await assert.rejects(synthesizePocket([mode], undefined, options), /inválido|não conseguiu/)
    await assertExited(options.modelPath)
  }
}))

test("changing worker configuration retires the idle process before loading another", () => fixture(async (options) => {
  await synthesizePocket(["first"], undefined, options)
  const pid = Number(await readFile(join(options.modelPath, "worker.pid"), "utf8"))
  await fixture(async (other) => {
    await synthesizePocket(["second"], undefined, other)
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" })
  })
}))

test("rejects missing local files, cancelled requests, empty input and concurrent loads", () => fixture(async (options) => {
  await assert.rejects(synthesizePocket(["text"], undefined, { ...options, modelPath: join(options.modelPath, "missing") }), /ausente/)
  await assert.rejects(synthesizePocket(["text"], AbortSignal.abort(), options))
  await assert.rejects(synthesizePocket(["  "], undefined, options), /Não há texto/)
  const pending = synthesizePocket(["hang"], undefined, { ...options, timeoutMs: 300 })
  await assert.rejects(synthesizePocket(["second"], undefined, options), /outra leitura/)
  await assert.rejects(pending, /demorou demais/)
}))

test("spawn failure clears the guard so a later valid request can run", () => fixture(async (options) => {
  await assert.rejects(synthesizePocket(["text"], undefined, { ...options, python: options.modelPath }), /iniciar/)
  assert.ok((await synthesizePocket(["retry"], undefined, options)).length > 44)
}))
