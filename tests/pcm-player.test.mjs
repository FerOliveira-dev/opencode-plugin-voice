import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile } from "node:fs/promises"
import ts from "typescript"
import { PcmFrames } from "../src/gui/pcm-stream.ts"

test("PCM player starts before EOF, pauses, holds FIFO until audio ends and cancels sources", async () => {
  const original = { window: globalThis.window, AudioContext: globalThis.AudioContext, fetch: globalThis.fetch, requestAnimationFrame: globalThis.requestAnimationFrame }
  const nodes = []
  let endStream
  let created
  let resolveStarted
  const started = new Promise((resolve) => { resolveStarted = resolve })
  class AudioContext {
    currentTime = 0
    state = "suspended"
    destination = {}
    createGain() { this.gainNode = { gain: { value: 1 }, connect() {}, disconnect() {} }; return this.gainNode }
    constructor() { created = this }
    async suspend() { this.state = "suspended" }
    async resume() { this.state = "running"; if (nodes.length) resolveStarted() }
    async close() { this.state = "closed" }
    createBuffer(channels, length, rate) { return { duration: length / rate, getChannelData: () => new Float32Array(length) } }
    createBufferSource() {
      const node = { connect() {}, disconnect() {}, start(at) { this.at = at }, stop() { this.stopped = true } }
      nodes.push(node)
      return node
    }
  }
  const bytes = Buffer.alloc(8)
  bytes.writeUInt32LE(4)
  bytes.writeInt16LE(123, 4)
  let reads = 0
  globalThis.__pcmTest = { PcmFrames }
  globalThis.window = { setInterval: () => 1, clearInterval() {} }
  globalThis.requestAnimationFrame = () => 1
  globalThis.AudioContext = AudioContext
  globalThis.fetch = async () => ({ ok: true, body: { getReader: () => ({
    read: async () => {
      reads++
      if (reads === 1) return { done: false, value: bytes }
      if (reads === 2) return new Promise((resolve) => { endStream = () => resolve({ done: false, value: Buffer.alloc(4) }) })
      return { done: true }
    }, releaseLock() {},
  }) } })
  let player
  try {
    const source = await readFile(new URL("../src/gui/player.ts", import.meta.url), "utf8")
    const stripped = source.replace(/^import[^\r\n]*[\r\n]+/gm, "")
    const helpers = `
      const { PcmFrames } = globalThis.__pcmTest;
      const createEffect = (effect) => effect();
      const createSignal = (initial) => { let value = initial; return [() => value, (next) => value = next] };
      const readSettings = () => ({tts:{engine:"libra",volume:50}});
      const playbackHold = () => undefined;
      const withDeadline = async (operation) => operation();
      const speakPrepare = async () => ({id:"stream",url:"http://test/pcm"});
      const speakCancel = async () => ({});
      const debugLog = async () => ({});
    `
    const output = ts.transpileModule(helpers + stripped, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText
    player = await import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`)
    let complete = false
    const playback = player.play({ toast: { show() {} } }, "One full response")
    playback.then(() => { complete = true })
    await started
    await new Promise(setImmediate)
    assert.equal(player.playerPhase(), "speaking")
    assert.equal(complete, false)
    assert.equal(nodes.length, 1)
    assert.equal(created.gainNode.gain.value, 0.5)
    player.togglePause()
    await new Promise(setImmediate)
    assert.equal(created.state, "suspended")
    player.togglePause()
    await new Promise(setImmediate)
    assert.equal(created.state, "running")
    endStream()
    await new Promise(setImmediate)
    assert.equal(complete, false)
    nodes[0].onended()
    await playback
    assert.equal(player.playerPhase(), "idle")
    assert.equal(created.state, "closed")
  } finally {
    player?.stop()
    Object.assign(globalThis, original)
    delete globalThis.__pcmTest
  }
})
