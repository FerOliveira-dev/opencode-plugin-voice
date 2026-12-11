import { installComposerButton, toggleDictation, recoverDictation } from "../src/gui/composer-button"
import { pendingDrafts } from "../src/gui/draft-store"
import { transcribeDraft } from "../src/gui/transcription-job"
import { decodeSegments, segmentPcm, encodeWav } from "../src/gui/audio-segments"
import { play, stop, playerActive, playerPhase } from "../src/gui/player"
import { installMessageButtons } from "../src/gui/message-button"
import { createAutoRead, subscribeAutoRead } from "../src/gui/auto-read"
import { enqueueReading, readingQueue, clearReadings } from "../src/gui/read-queue"
import { loadSettings } from "../src/gui/settings-store"
import { DEFAULT_SETTINGS } from "../src/settings"
import { createSignal } from "solid-js"

const nativeAudioContext = window.AudioContext
const synthetic = await fetch("/synthetic.wav").then((response) => response.arrayBuffer())
const state = { fail: false, inserted: [] as string[], submitted: [] as string[], prompt: "", calls: 0, session: "synthetic-session", openSessions: ["synthetic-session", "synthetic-other"], microphoneCalls: 0, messages: [] as string[], readRequests: [] as string[], speechRequests: [] as string[], cancelledReads: [] as string[] }
const [activeSession, setActiveSession] = createSignal(state.session)
const [draftTab, setDraftTab] = createSignal<string>()
let createdOnTab: string | undefined
const promptRequests: Array<{ sessionID: string; id: string; text: string }> = []
let releaseTranscription: (() => void) | undefined
let transcriptionGate: Promise<void> | undefined
const pendingReadPreparations: Array<(value: { id: string; url: string }) => void> = []
let readIdentifier = 0

class FakeMediaRecorder extends EventTarget {
  state = "inactive"
  mimeType = "audio/wav"
  start() { this.state = "recording" }
  stop() {
    this.state = "inactive"
    queueMicrotask(() => {
      const event = new Event("dataavailable") as Event & { data: Blob }
      event.data = new Blob([synthetic], { type: "audio/wav" })
      this.dispatchEvent(event)
      this.dispatchEvent(new Event("stop"))
    })
  }
}

Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
  getUserMedia: async () => { state.microphoneCalls++; return { getTracks: () => [{ stop() {} }] } },
} })
Object.defineProperty(window, "MediaRecorder", { configurable: true, value: FakeMediaRecorder })
Object.defineProperty(window, "AudioContext", { configurable: true, value: class {
  private native = new nativeAudioContext({ sampleRate: 16000 })
  createMediaStreamSource() { return { connect() {} } }
  createAnalyser() { return { fftSize: 512, getFloatTimeDomainData() {} } }
  decodeAudioData(bytes: ArrayBuffer) { return this.native.decodeAudioData(bytes) }
  close() { return this.native.close() }
} })

const server = {
  id: "synthetic-server",
  data: { session: { get: () => ({ agent: "synthetic-agent" }) } },
  client: { session: { prompt: async (input: { sessionID: string; id: string; text: string }) => {
    promptRequests.push(input)
    state.submitted.push(input.text)
  } } },
}
const ctx = {
  sessions: {
    current: () => draftTab() ? undefined : ({ key: activeSession(), id: activeSession(), tab: createdOnTab, server }),
    list: () => state.openSessions.map((id) => ({ key: id, id, server })),
  },
  tabs: { list: () => draftTab() ? [{ key: draftTab(), active: true }] : [] },
  screen: { current: () => draftTab() ? undefined : ({ composer: { insert: (text: string) => { state.inserted.push(text); state.prompt += text }, text: () => state.prompt, model: () => undefined, focus() {} } }) },
  toast: { show: (input: { title: string }) => state.messages.push(input.title) },
  client: { rpc: () => ({
    getSettings: async () => ({ ...DEFAULT_SETTINGS, tts: { ...DEFAULT_SETTINGS.tts, engine: "pocket", autoSpeak: true } }),
    assistantText: async (input: { partID: string }) => {
      state.readRequests.push(input.partID)
      return { messageID: input.partID.split(":")[0], text: `Texto da resposta ${input.partID}` }
    },
    // Keep playback in preparation without calling an external speech service.
    speakPrepare: ({ text }: { text: string }) => {
      state.speechRequests.push(text)
      return new Promise((resolve) => { pendingReadPreparations.push(resolve) })
    },
    speakCancel: async ({ id }: { id: string }) => { state.cancelledReads.push(id); return {} },
    transcribe: async () => {
      state.calls++
      await transcriptionGate
      if (state.fail) throw { data: { message: "Provider HTTP 403: falha sintética de teste" } }
      return { text: "Texto recuperado sem repetir a gravação." }
    },
  }) },
} as unknown as Parameters<typeof installComposerButton>[0]

document.querySelector("form")!.addEventListener("submit", (event) => {
  event.preventDefault()
  const key = draftTab()
  if (key) {
    const editor = document.querySelector<HTMLElement>('[data-component="composer-editor"]')!
    state.submitted.push(editor.innerText)
    editor.textContent = ""
    createdOnTab = key
    setActiveSession(`created-${key}`)
    setDraftTab(undefined)
    return
  }
  state.submitted.push(state.prompt)
  state.prompt = ""
})

installComposerButton(ctx)
const uninstallMessages = installMessageButtons(ctx)
await loadSettings(ctx)
const autoRead = createAutoRead({
  sessions: () => state.openSessions.map((id) => ({ key: id, id, serverID: "synthetic-server" })),
  enabled: () => true,
  enqueue: (session, text) => {
    const partID = `${text.assistantMessageID}:text:${text.ordinal}`
    return enqueueReading({ id: `${session.key}|${partID}`, ctx,
      source: { sessionKey: session.key, messageID: text.assistantMessageID, partID }, automatic: true, text: text.text })
  },
  onError: (error) => { state.messages.push(String(error)) },
})
const completionHandlers = new Map<string, (event: { data: { sessionID: string; assistantMessageID: string; ordinal: number; text: string } }) => void>()
subscribeAutoRead({ on: (type, handler) => { completionHandlers.set(type, handler); return () => { completionHandlers.delete(type) } } }, "synthetic-server", autoRead)
await recoverDictation(ctx)
Object.assign(window, { VoiceHarness: {
  state,
  promptRequests,
  switchSession: (id: string) => { state.session = id; setActiveSession(id); setDraftTab(undefined) },
  openDraftTab: setDraftTab,
  toggle: () => toggleDictation(ctx),
  drafts: (key = "synthetic-session") => pendingDrafts(key),
  recover: () => recoverDictation(ctx),
  playReadAloud: () => { void play(ctx, "Teste sintético de posicionamento") },
  stopReadAloud: () => { clearReadings(); stop() },
  queue: () => ({ active: readingQueue().active?.id, waiting: readingQueue().waiting.map((entry) => entry.id) }),
  phase: playerPhase,
  readyReadAloud: () => { pendingReadPreparations.splice(0).forEach((resolve) => resolve({ id: `synthetic-read-${++readIdentifier}`, url: "/synthetic.wav" })) },
  completeAutoRead: (sessionID = state.session, messageID = "synthetic-auto", ordinal = 0, text = "Leitura automática sintética.") => completionHandlers.get("session.text.ended")?.({ data: { sessionID, assistantMessageID: messageID, ordinal, text } }),
  uninstallMessages,
  hold: () => { transcriptionGate = new Promise<void>((resolve) => { releaseTranscription = resolve }) },
  release: () => { releaseTranscription?.(); transcriptionGate = undefined },
  transcribeDraft, decodeSegments, segmentPcm, encodeWav,
} })
document.title = "Voice reliability — synthetic tests"
