import assert from "node:assert/strict"
import { test } from "node:test"
import { build } from "esbuild"

async function load(path) {
  const result = await build({ entryPoints: [path], bundle: true, platform: "node", format: "esm", write: false })
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`)
}
const { segmentPcm } = await load("src/gui/audio-segments.ts")
const { transcribeDraft } = await load("src/gui/transcription-job.ts")
const { Recorder } = await load("src/gui/recorder.ts")
const { submitComposer } = await load("src/gui/composer-submit.ts")
const { withDeadline } = await load("src/gui/deadline.ts")
const { selectedAssistantText, selectedMessageText } = await load("src/service.ts")

test("read-aloud selects the exact older response and text ordinal, not the latest reply or reasoning", () => {
  const messages = [
    { id: "old", type: "assistant", content: [{ type: "reasoning", text: "private thought" }, { type: "text", text: "first" }, { type: "text", text: "second" }] },
    { id: "user", type: "user", content: [{ type: "text", text: "user text" }] },
    { id: "new", type: "assistant", content: [{ type: "text", text: "latest" }] },
  ]
  assert.deepEqual(selectedAssistantText(messages, "old:text:1"), { messageID: "old", text: "second" })
  assert.equal(selectedAssistantText(messages, "old:reasoning:0"), undefined)
  assert.equal(selectedAssistantText(messages, "old:text:2"), undefined)
  assert.equal(selectedAssistantText(messages, "missing:text:0"), undefined)
  assert.equal(selectedAssistantText(messages, "user:text:0"), undefined)
})

test("read-aloud selects one message by id, so replies before the last compaction still work", () => {
  const message = { id: "old", type: "assistant", content: [{ type: "reasoning", text: "private thought" }, { type: "text", text: "first" }, { type: "text", text: "second" }] }
  assert.deepEqual(selectedMessageText(message, "old:text:1"), { messageID: "old", text: "second" })
  assert.equal(selectedMessageText(message, "old:reasoning:0"), undefined)
  assert.equal(selectedMessageText(message, "old:text:2"), undefined)
  assert.equal(selectedMessageText(message, "other:text:0"), undefined)
  assert.equal(selectedMessageText(undefined, "old:text:0"), undefined)
  assert.equal(selectedMessageText({ id: "old", type: "user", content: [{ type: "text", text: "user" }] }, "old:text:0"), undefined)
})

test("deadline releases the caller even when the transport ignores cancellation", async () => {
  let requestSignal
  await assert.rejects(withDeadline((signal) => {
    requestSignal = signal
    return new Promise(() => {})
  }, 15, "service did not respond"), /service did not respond/)
  assert.equal(requestSignal.aborted, true)
})

test("deadline honors cancellation immediately without waiting for the transport", async () => {
  const controller = new AbortController()
  const pending = withDeadline(() => new Promise(() => {}), 1000, "too late", controller.signal)
  controller.abort(new Error("user cancelled"))
  await assert.rejects(pending, /user cancelled/)
})

test("a late transport response cannot resume a timed out attempt", async () => {
  let resolve
  let continued = false
  const pending = withDeadline(() => new Promise((done) => { resolve = done }), 15, "expired")
    .then(() => { continued = true })
  await assert.rejects(pending, /expired/)
  resolve("late transcription")
  await Promise.resolve()
  assert.equal(continued, false)
})

test("deadline returns successful operations and removes the parent abort listener", async () => {
  const controller = new AbortController()
  let signal
  assert.equal(await withDeadline(async (value) => { signal = value; return "text" }, 1000, "expired", controller.signal), "text")
  controller.abort()
  assert.equal(signal.aborted, false)
})

const draft = () => ({ id: "synthetic", sessionKey: "test", createdAt: 0, raw: new Blob(["original"]), seconds: 130, texts: [], inserted: false })
const segments = Array.from({ length: 3 }, (_, index) => ({ audio: Uint8Array.of(index), seconds: 45 }))

function submission() {
  const current = draft()
  current.inserted = true
  let prompt = "existing text and transcript"
  let calls = 0
  const form = {
    isConnected: true,
    querySelector: (selector) => selector.includes("exit-shell") ? null : { disabled: false },
    requestSubmit: () => { calls++; prompt = "" },
  }
  return {
    current, form, calls: () => calls,
    options: { draft: current, transcript: "transcript", composer: { text: () => prompt }, sessionKey: () => "test", save: async () => {}, form: () => form, signal: new AbortController().signal },
  }
}

test("blue action uses the native form exactly once and persists the attempt before sending", async () => {
  const attempt = submission()
  let persisted = false
  attempt.options.save = async (value) => { persisted = value.sendAttempted === true }
  const submit = attempt.form.requestSubmit
  attempt.form.requestSubmit = () => { assert.equal(persisted, true); submit() }
  await submitComposer(attempt.options)
  assert.equal(attempt.calls(), 1)
  assert.equal(attempt.current.sendAttempted, true)
})

test("an uncertain submission cannot be automatically duplicated", async () => {
  const attempt = submission()
  let calls = 0
  attempt.form.requestSubmit = () => { calls++; throw new Error("uncertain delivery") }
  await assert.rejects(submitComposer(attempt.options), /uncertain delivery/)
  await assert.rejects(submitComposer(attempt.options), /já foi acionado/)
  assert.equal(calls, 1)
  assert.equal(await attempt.current.raw.text(), "original")
})

test("never auto-submits an unavailable form, a disabled send button, or shell mode", async () => {
  const missing = submission()
  await assert.rejects(submitComposer({ ...missing.options, form: () => null }), /não está disponível/)
  const disabled = submission()
  disabled.form.querySelector = () => ({ disabled: true })
  await assert.rejects(submitComposer(disabled.options), /não está disponível/)
  const shell = submission()
  shell.form.querySelector = () => ({ disabled: false })
  await assert.rejects(submitComposer(shell.options), /modo shell/)
  assert.equal(missing.calls() + disabled.calls() + shell.calls(), 0)
})

test("changing session while the send intent is persisted prevents submission", async () => {
  const attempt = submission()
  let session = "test"
  attempt.options.sessionKey = () => session
  attempt.options.save = async () => { session = "other" }
  await assert.rejects(submitComposer(attempt.options), /conversa mudou/)
  assert.equal(attempt.calls(), 0)
  assert.equal(attempt.current.sendAttempted, false)
})

test("long dictation segments contain every sample exactly once and never exceed 50s", () => {
  const rate = 16000
  const pcm = Int16Array.from({ length: rate * 131 + 73 }, (_, index) => index % 32000)
  const chunks = segmentPcm(pcm, rate)
  assert.ok(chunks.length >= 3)
  let offset = 0
  for (const chunk of chunks) {
    assert.ok(chunk.seconds <= 50)
    const view = new DataView(chunk.audio.buffer)
    assert.equal(view.getUint32(24, true), rate)
    const length = view.getUint32(40, true) / 2
    for (let index = 0; index < length; index++) assert.equal(view.getInt16(44 + index * 2, true), pcm[offset + index])
    offset += length
  }
  assert.equal(offset, pcm.length)
})

test("failure preserves original audio and checkpoints, retry resumes without retranscribing completed segments", async () => {
  let saved
  const current = draft()
  const calls = []
  const dependencies = {
    save: async (value) => { saved = structuredClone(value) },
    transcribe: async (audio) => {
      calls.push(audio[0])
      if (audio[0] === 2) throw { data: { message: "Provider HTTP 403: unavailable" } }
      return `part ${audio[0]}`
    },
    progress() {}, wait: async () => {},
  }
  await assert.rejects(transcribeDraft(current, segments, dependencies, new AbortController().signal))
  assert.equal(await saved.raw.text(), "original")
  assert.deepEqual(saved.texts, ["part 0", "part 1"])
  const result = await transcribeDraft(saved, segments, { ...dependencies, transcribe: async (audio) => { calls.push(audio[0]); return "part 2" } }, new AbortController().signal)
  assert.equal(result, "part 0 part 1 part 2")
  assert.deepEqual(calls, [0, 1, 2, 2])
})

test("transient failures retry at most three times without losing the recording", async () => {
  const current = draft()
  let calls = 0
  await assert.rejects(transcribeDraft(current, segments, {
    save: async () => {}, transcribe: async () => { calls++; throw new Error("Provider HTTP 503") },
    progress() {}, wait: async () => {},
  }, new AbortController().signal), /503/)
  assert.equal(calls, 3)
  assert.equal(await current.raw.text(), "original")
  assert.deepEqual(current.texts, [])
})

test("cannot send audio before a durable backup and never retries permanent validation errors", async () => {
  let calls = 0
  const dependencies = {
    save: async () => { throw new Error("disk full") },
    transcribe: async () => { calls++; return "text" }, progress() {}, wait: async () => {},
  }
  await assert.rejects(transcribeDraft(draft(), segments, dependencies, new AbortController().signal), /disk full/)
  assert.equal(calls, 0)
  await assert.rejects(transcribeDraft(draft(), segments, {
    ...dependencies, save: async () => {}, transcribe: async () => { calls++; throw new Error("Provider HTTP 422 (audio_invalid_format)") },
  }, new AbortController().signal), /422/)
  assert.equal(calls, 1)
})

test("pause keeps completed text and audio without adding the aborted chunk", async () => {
  const current = draft()
  const controller = new AbortController()
  await assert.rejects(transcribeDraft(current, segments, {
    save: async () => {},
    transcribe: async () => { controller.abort(new Error("paused")); return "late response" },
    progress() {}, wait: async () => {},
  }, controller.signal), /paused/)
  assert.deepEqual(current.texts, [])
  assert.equal(await current.raw.text(), "original")
})

test("silence in one segment does not discard the rest of a long dictation", async () => {
  const text = await transcribeDraft(draft(), segments, {
    save: async () => {}, transcribe: async (audio) => {
      if (audio[0] === 1) throw { message: "Provider HTTP 422 (audio_no_voice)" }
      return `part ${audio[0]}`
    }, progress() {}, wait: async () => {},
  }, new AbortController().signal)
  assert.equal(text, "part 0 part 2")
})

test("recorder retains the final dataavailable blob before releasing tracks", async () => {
  let stoppedTracks = false
  class FakeMediaRecorder extends EventTarget {
    state = "inactive"; mimeType = "audio/webm"
    start() { this.state = "recording" }
    stop() {
      this.state = "inactive"
      queueMicrotask(() => {
        const event = new Event("dataavailable")
        event.data = new Blob(["final recording bytes"])
        this.dispatchEvent(event)
        this.dispatchEvent(new Event("stop"))
      })
    }
  }
  const original = Object.fromEntries(["navigator", "AudioContext", "MediaRecorder", "requestAnimationFrame"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stoppedTracks = true } }] }) } } })
  globalThis.MediaRecorder = FakeMediaRecorder
  globalThis.requestAnimationFrame = () => 1
  globalThis.AudioContext = class {
    createMediaStreamSource() { return { connect() {} } }
    createAnalyser() { return { fftSize: 512, getFloatTimeDomainData() {} } }
    async close() {}
  }
  try {
    const recorder = new Recorder()
    await recorder.start()
    const result = await recorder.stop()
    assert.equal(await result.raw.text(), "final recording bytes")
    assert.equal(await recorder.snapshot().raw.text(), "final recording bytes")
    assert.equal(stoppedTracks, true)
    await recorder.discard()
    assert.equal(recorder.snapshot().raw.size, 0)
    assert.equal(recorder.recording, false)
  } finally {
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})
