import assert from "node:assert/strict"
import { test } from "node:test"
import { createSpeechQueue } from "../src/gui/speech-queue.ts"

function deferred() {
  let resolve
  let reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
const tick = () => new Promise(setImmediate)

function fixture(run) {
  const state = { started: [], errors: [], stops: 0, active: undefined, waiting: [] }
  const gates = new Map()
  const queue = createSpeechQueue({
    run: run ?? (async (entry) => { state.started.push(entry.id); const gate = deferred(); gates.set(entry.id, gate); await gate.promise }),
    stop: () => { state.stops++ },
    changed: (active, waiting) => { state.active = active; state.waiting = waiting },
    error: (error) => { state.errors.push(error) },
  })
  return { queue, state, gates }
}

test("one FIFO covers manual/automatic reads across tabs and waits for audio completion", async () => {
  const { queue, state, gates } = fixture()
  queue.enqueue({ id: "a", session: "tab-a", automatic: true })
  queue.enqueue({ id: "b", session: "tab-b", automatic: false })
  queue.enqueue({ id: "c", session: "tab-a", automatic: true })
  await tick()
  assert.deepEqual(state.started, ["a"])
  assert.deepEqual(state.waiting.map((entry) => entry.id), ["b", "c"])
  gates.get("a").resolve(); await tick()
  assert.deepEqual(state.started, ["a", "b"])
  gates.get("b").resolve(); await tick()
  assert.deepEqual(state.started, ["a", "b", "c"])
  gates.get("c").resolve(); await tick()
  assert.equal(state.active, undefined)
  queue.dispose()
})

test("duplicate queued or active entries never overlap", async () => {
  const { queue, state } = fixture()
  assert.equal(queue.enqueue({ id: "a" }), true)
  assert.equal(queue.enqueue({ id: "a" }), false)
  assert.equal(queue.enqueue({ id: "b" }), true)
  assert.equal(queue.enqueue({ id: "b" }), false)
  await tick()
  assert.deepEqual(state.started, ["a"])
  queue.dispose()
})

test("cancelling a queued message leaves current audio running", async () => {
  const { queue, state, gates } = fixture()
  queue.enqueue({ id: "a" }); queue.enqueue({ id: "b" }); queue.enqueue({ id: "c" })
  await tick()
  queue.cancelWhere((entry) => entry.id === "b")
  assert.equal(state.stops, 0)
  gates.get("a").resolve(); await tick()
  assert.deepEqual(state.started, ["a", "c"])
  queue.dispose()
})

test("cancelling current audio releases the queue and starts the next tab", async () => {
  const { queue, state } = fixture()
  queue.enqueue({ id: "a" }); queue.enqueue({ id: "b" })
  await tick()
  queue.cancelWhere((entry) => entry.id === "a")
  await tick()
  assert.equal(state.stops, 1)
  assert.deepEqual(state.started, ["a", "b"])
  queue.dispose()
})

test("cancellation while a text lookup ignores abort cannot play that text later", async () => {
  const lookup = deferred()
  const played = []
  const { queue } = fixture(async (entry, signal) => {
    if (entry.id === "lookup") await lookup.promise
    signal.throwIfAborted()
    played.push(entry.id)
  })
  queue.enqueue({ id: "lookup" }); queue.enqueue({ id: "next" })
  await tick()
  queue.cancelWhere((entry) => entry.id === "lookup")
  await tick()
  lookup.resolve(); await tick()
  assert.deepEqual(played, ["next"])
  queue.dispose()
})

test("clear/escape cancels active generation and all waiting messages", async () => {
  const { queue, state } = fixture()
  queue.enqueue({ id: "a" }); queue.enqueue({ id: "b" })
  await tick()
  queue.clear(); await tick()
  assert.equal(state.stops, 1)
  assert.equal(state.active, undefined)
  assert.deepEqual(state.waiting, [])
  assert.deepEqual(state.started, ["a"])
  queue.dispose()
})

test("disabling auto-read removes automatic entries but preserves manual ones", async () => {
  const { queue, state } = fixture()
  queue.enqueue({ id: "a", automatic: true })
  queue.enqueue({ id: "b", automatic: true })
  queue.enqueue({ id: "c", automatic: false })
  await tick()
  queue.cancelWhere((entry) => entry.automatic)
  await tick()
  assert.deepEqual(state.started, ["a", "c"])
  queue.dispose()
})

test("one failed message does not block the rest of the queue", async () => {
  const { queue, state, gates } = fixture()
  queue.enqueue({ id: "a" }); queue.enqueue({ id: "b" })
  await tick()
  gates.get("a").reject(new Error("Synthetic playback failure")); await tick()
  assert.equal(state.errors.length, 1)
  assert.deepEqual(state.started, ["a", "b"])
  queue.dispose()
})

test("plugin disposal cancels everything and rejects new work", async () => {
  const { queue, state } = fixture()
  queue.enqueue({ id: "a" }); queue.enqueue({ id: "b" })
  await tick()
  queue.dispose(); await tick()
  assert.equal(queue.enqueue({ id: "c" }), false)
  assert.deepEqual(state.started, ["a"])
  assert.deepEqual(state.waiting, [])
})

test("queue capacity is bounded without dropping previously accepted work", async () => {
  const { queue, state } = fixture()
  queue.enqueue({ id: "active" })
  for (let index = 0; index < 100; index++) queue.enqueue({ id: String(index) })
  assert.throws(() => queue.enqueue({ id: "overflow" }), /fila de leitura está cheia/)
  assert.equal(state.waiting.length, 100)
  queue.dispose()
})

test("dictation defers new readings across tabs and resumes in order", async () => {
  const { queue, state, gates } = fixture()
  queue.setPaused(true)
  queue.enqueue({ id: "a", session: "tab-a", automatic: true })
  queue.enqueue({ id: "b", session: "tab-b", automatic: true })
  queue.enqueue({ id: "c", session: "tab-c", automatic: false })
  queue.cancelWhere((entry) => entry.id === "b")
  await tick()
  assert.deepEqual(state.started, [])
  assert.deepEqual(state.waiting.map((entry) => entry.id), ["a", "c"])

  queue.setPaused(false)
  await tick()
  queue.setPaused(true)
  gates.get("a").resolve()
  await tick()
  assert.deepEqual(state.started, ["a"])

  queue.setPaused(false)
  await tick()
  assert.deepEqual(state.started, ["a", "c"])
  queue.dispose()
})
