import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile } from "node:fs/promises"
import ts from "typescript"
import { createSpeechQueue } from "../src/gui/speech-queue.ts"

const tick = () => new Promise(setImmediate)

test("GUI reload during playback recreates its queue in the same module", async () => {
  const played = []
  const completions = []
  let held = false
  globalThis.__readQueueLifecycle = {
    createSpeechQueue,
    play: (_ctx, text) => {
      played.push(text)
      return new Promise((resolve) => completions.push(resolve))
    },
    stop: () => { completions.splice(0).forEach((resolve) => resolve()) },
    setPlaybackHold: (value) => { held = value },
  }
  let readings
  try {
    const source = await readFile(new URL("../src/gui/read-queue.ts", import.meta.url), "utf8")
    const helpers = `
      const { createSpeechQueue, play, stop, setPlaybackHold } = globalThis.__readQueueLifecycle;
      const createSignal = (initial) => { let value = initial; return [() => value, (next) => value = next] };
      const readSettings = () => ({tts:{autoSpeak:true}});
      const errorMessage = String;
    `
    const output = ts.transpileModule(helpers + source.replace(/^import[^\r\n]*[\r\n]+/gm, ""), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText
    readings = await import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`)
    const entry = (id, automatic = false) => ({
      id, automatic, text: id, source: { sessionKey: id, messageID: id },
      ctx: { toast: { show(error) { assert.fail(JSON.stringify(error)) } } },
    })

    const cleanup = readings.initializeReadings()
    readings.enqueueReading(entry("automatic", true))
    readings.enqueueReading(entry("old-waiting"))
    await tick()
    assert.deepEqual(played, ["automatic"])

    readings.holdReadings(true)
    cleanup()
    assert.equal(held, false)
    assert.deepEqual(readings.readingQueue(), { waiting: [] })
    assert.equal(readings.enqueueReading(entry("while-unloaded")), false)

    const cleanupNext = readings.initializeReadings()
    assert.equal(readings.enqueueReading(entry("manual-tab-b")), true)
    // Old cleanup and asynchronous completion must not affect the new queue.
    cleanup()
    await tick()
    assert.deepEqual(played, ["automatic", "manual-tab-b"])
    assert.equal(readings.readingQueue().active.id, "manual-tab-b")
    readings.enqueueReading(entry("manual-tab-c"))
    completions.shift()()
    await tick()
    assert.deepEqual(played, ["automatic", "manual-tab-b", "manual-tab-c"])
    cleanupNext()
    await tick()
    assert.deepEqual(readings.readingQueue(), { waiting: [] })
  } finally {
    readings?.disposeReadings()
    delete globalThis.__readQueueLifecycle
  }
})
