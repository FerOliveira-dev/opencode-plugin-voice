import assert from "node:assert/strict"
import { test } from "node:test"
import { createEffect, createRoot, createSignal, onCleanup } from "solid-js/dist/solid.js"
import { createAutoRead, subscribeAutoRead, subscribeOpenServers } from "../src/gui/auto-read.ts"

const text = (sessionID = "a", messageID = "message", ordinal = 0) => ({ sessionID, assistantMessageID: messageID, ordinal, text: "Mensagem concluída." })

function fixture() {
  const state = {
    sessions: [{ key: "server\na", id: "a", serverID: "server" }, { key: "server\nb", id: "b", serverID: "server" }],
    enabled: true, queued: [], errors: [],
  }
  const options = {
    sessions: () => state.sessions, enabled: () => state.enabled,
    enqueue: (session, text) => { state.queued.push({ key: session.key, text }); return true },
    onError: (error) => { state.errors.push(error) },
  }
  return { state, options, auto: createAutoRead(options) }
}

test("text completion queues intermediate text immediately without waiting for execution success", () => {
  const { state, auto } = fixture()
  const handlers = new Map()
  const unsubscribe = subscribeAutoRead({ on: (type, handler) => { handlers.set(type, handler); return () => handlers.delete(type) } }, "server", auto)
  assert.deepEqual([...handlers.keys()], ["session.text.ended"])
  handlers.get("session.text.ended")({ data: text() })
  assert.equal(state.queued.length, 1)
  unsubscribe()
  assert.equal(handlers.size, 0)
})

test("messages from open background tabs enter the same queue in event order", () => {
  const { state, auto } = fixture()
  auto.textEnded("server", text("a", "intermediate-a"))
  auto.textEnded("server", text("b", "intermediate-b"))
  auto.textEnded("server", text("a", "final-a"))
  assert.deepEqual(state.queued.map((entry) => [entry.key, entry.text.assistantMessageID]), [
    ["server\na", "intermediate-a"], ["server\nb", "intermediate-b"], ["server\na", "final-a"],
  ])
})

test("the desktop's owner-scoped listener survives opening another tab on the same server", () => {
  const { state, auto } = fixture()
  const listeners = new Set()
  const server = { id: "server", data: { on: (_type, handler) => {
    listeners.add(handler)
    const remove = () => listeners.delete(handler)
    onCleanup(remove)
    return remove
  } } }
  const [tabs, setTabs] = createSignal([{ server }])
  const dispose = createRoot((dispose) => {
    createEffect(() => subscribeOpenServers(tabs(), auto, onCleanup))
    return dispose
  })
  const emit = (data) => listeners.forEach((handler) => handler({ data }))
  try {
    emit(text("a", "first"))
    setTabs([{ server }, { server }])
    assert.equal(listeners.size, 1)
    emit(text("b", "second"))
    emit(text("a", "third"))
    assert.deepEqual(state.queued.map(({ text }) => text.assistantMessageID), ["first", "second", "third"])
  } finally {
    dispose()
  }
  assert.equal(listeners.size, 0)
})

test("replayed text is not repeated, but another text ordinal in the same message is read", () => {
  const { state, auto } = fixture()
  auto.textEnded("server", text())
  auto.textEnded("server", text())
  auto.textEnded("server", text("a", "message", 1))
  assert.deepEqual(state.queued.map((entry) => entry.text.ordinal), [0, 1])
})

test("disabled auto-read, closed tabs, other servers and empty text never enqueue", () => {
  const { state, auto } = fixture()
  state.enabled = false
  auto.textEnded("server", text())
  state.enabled = true
  auto.textEnded("server", text("closed"))
  auto.textEnded("other-server", text())
  auto.textEnded("server", { ...text(), text: " " })
  assert.deepEqual(state.queued, [])
})

test("enabling auto-read only reads subsequent text events, not loaded conversation history", () => {
  const { state, auto } = fixture()
  state.enabled = false
  auto.textEnded("server", text("a", "old"))
  state.enabled = true
  assert.deepEqual(state.queued, [])
  auto.textEnded("server", text("a", "new"))
  assert.deepEqual(state.queued.map((entry) => entry.text.assistantMessageID), ["new"])
})

test("same message identifiers on different servers remain independent", () => {
  const { state, auto } = fixture()
  state.sessions.push({ key: "other\na", id: "a", serverID: "other" })
  auto.textEnded("server", text())
  auto.textEnded("other", text())
  assert.deepEqual(state.queued.map((entry) => entry.key), ["server\na", "other\na"])
})

test("an already queued manual read also suppresses later event replay", () => {
  const { options } = fixture()
  let requests = 0
  const auto = createAutoRead({ ...options, enqueue: () => { requests++; return false } })
  auto.textEnded("server", text())
  auto.textEnded("server", text())
  assert.equal(requests, 1)
})

test("queue errors are visible and do not permanently prevent a retry", () => {
  const { state, options } = fixture()
  let fail = true
  const auto = createAutoRead({ ...options, enqueue: (...args) => { if (fail) throw new Error("Synthetic queue error"); return options.enqueue(...args) } })
  auto.textEnded("server", text())
  assert.equal(state.errors.length, 1)
  fail = false
  auto.textEnded("server", text())
  assert.equal(state.queued.length, 1)
})

test("plugin disposal prevents any additional auto-read", () => {
  const { state, auto } = fixture()
  auto.dispose()
  auto.textEnded("server", text())
  assert.deepEqual(state.queued, [])
})
