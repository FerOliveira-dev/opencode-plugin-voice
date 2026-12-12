import { createSignal, createEffect } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { speak, speakPlan, speakPrepare, speakCancel, debugLog } from "./client"
import { withDeadline } from "./deadline"
import { fromBase64 } from "./recorder"
import { readSettings } from "./settings-store"
import { playbackHold } from "./reading-hold"
import { PcmFrames } from "./pcm-stream"

// Libra schedules PCM from one request while the resident model keeps generating.

export type PlayerPhase = "idle" | "planning" | "speaking" | "paused" | "error"

export interface PlayerBar {
  value: number
  start: number
  end: number
}

export interface ReadingSource {
  messageID: string
  partID?: string
  sessionKey?: string
}

const [source, setSource] = createSignal<ReadingSource | null>(null)

export function playerSource(): ReadingSource | null {
  return source()
}

const [phase, setPhase] = createSignal<PlayerPhase>("idle")
const [elapsed, setElapsed] = createSignal(0)
const [total, setTotal] = createSignal<number | null>(null)
const [error, setError] = createSignal("")

export function playerPhase(): PlayerPhase {
  return phase()
}

export function playerElapsed(): number {
  return elapsed()
}

export function playerTotal(): number | null {
  return total()
}

/** Kept for the player view; single-file playback never "pumps" chunks. */
export function playerPumping(): boolean {
  return false
}

export function playerError(): string {
  return error()
}

export function playerActive(): boolean {
  return phase() !== "idle"
}

let bars: PlayerBar[] = []

export function playerBars(): readonly PlayerBar[] {
  return bars
}

let audioEl: HTMLAudioElement | null = null
let objectUrl: string | null = null
let mediaNode: MediaElementAudioSourceNode | null = null
let analyser: AnalyserNode | null = null
let waveContext: AudioContext | null = null
let generation = 0
let controller: AbortController | null = null
let clockRunning = false
let lastText = ""
let lastContext: Context | null = null
let completePlayback: (() => void) | null = null
let cancellation: Promise<unknown> = Promise.resolve()
let pcmContext: AudioContext | null = null
let pcmGain: GainNode | null = null
let pcmSources = new Set<AudioBufferSourceNode>()

function settlePlayback(): void {
  const complete = completePlayback
  completePlayback = null
  complete?.()
}
let utterance: SpeechSynthesisUtterance | null = null
const outputVolume = (): number => (readSettings().tts.volume ?? 100) / 100
createEffect(() => {
  const volume = outputVolume()
  if (audioEl) audioEl.volume = volume
  if (pcmGain) pcmGain.gain.value = volume
  if (utterance) utterance.volume = volume
})
let streamId: string | null = null
let systemStart = 0
let systemPausedAt = 0
let systemPausedTotal = 0
let systemKeepAlive: number | null = null

// One window at a time owns playback, so two windows cannot speak together.
const WINDOW_ID = Math.random().toString(36).slice(2)
const LOCK_KEY = "opencode-to-speech:playback-owner"
let heartbeat: number | null = null

function acquireLock(): boolean {
  try {
    const raw = localStorage.getItem(LOCK_KEY)
    if (raw) {
      const [owner, at] = raw.split("|")
      if (owner && owner !== WINDOW_ID && Date.now() - Number(at) < 2500) return false
    }
    renewal()
    return true
  } catch {
    return true
  }
}

function renewal(): void {
  try {
    localStorage.setItem(LOCK_KEY, `${WINDOW_ID}|${Date.now()}`)
  } catch {
    // storage unavailable
  }
}

function releaseLock(): void {
  if (heartbeat !== null) {
    window.clearInterval(heartbeat)
    heartbeat = null
  }
  try {
    const raw = localStorage.getItem(LOCK_KEY)
    if (raw?.startsWith(`${WINDOW_ID}|`)) localStorage.removeItem(LOCK_KEY)
  } catch {
    // storage unavailable
  }
}

function describeError(reason: unknown): string {
  if (reason instanceof Error) return reason.message
  if (reason && typeof reason === "object") {
    const record = reason as Record<string, unknown>
    if (typeof record.message === "string" && record.message) return record.message
    const data = record.data
    if (data && typeof data === "object" && typeof (data as Record<string, unknown>).message === "string") {
      return String((data as Record<string, unknown>).message)
    }
    try {
      return JSON.stringify(record)
    } catch {
      return String(reason)
    }
  }
  return String(reason)
}

function trace(ctx: Context, message: string): void {
  try {
    void debugLog(ctx, message)
  } catch {
    // logging must never break playback
  }
}

function releaseAudio(): void {
  for (const node of pcmSources) { node.onended = null; node.stop() }
  pcmSources.clear()
  if (pcmContext) void pcmContext.close()
  pcmContext = null
  pcmGain?.disconnect()
  pcmGain = null
  if (audioEl) {
    audioEl.pause()
    audioEl.src = ""
    audioEl = null
  }
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
  try {
    mediaNode?.disconnect()
    analyser?.disconnect()
  } catch {
    // already disconnected
  }
  mediaNode = null
  analyser = null
}

function reset(): void {
  setSource(null)
  if (systemKeepAlive !== null) {
    window.clearInterval(systemKeepAlive)
    systemKeepAlive = null
  }
  if (utterance) {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // synthesis unavailable
    }
    utterance = null
  }
  releaseAudio()
  bars = []
  setElapsed(0)
  setTotal(null)
  setError("")
  clockRunning = false
}

function cancelStream(): void {
  if (!streamId) return
  const ctx = lastContext
  const id = streamId
  streamId = null
  if (ctx) cancellation = Promise.all([cancellation, speakCancel(ctx, id).catch(() => {})]).then(() => undefined)
}

export function stop(): void {
  generation++
  controller?.abort()
  controller = null
  cancelStream()
  releaseLock()
  reset()
  setPhase("idle")
  lastText = ""
  lastContext = null
  settlePlayback()
}

export async function play(ctx: Context, text: string, readingSource?: ReadingSource): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed) return
  if (playerActive() && lastText === trimmed && phase() !== "error") return
  stop()
  setSource(readingSource ?? null)
  const gen = ++generation
  lastText = trimmed
  lastContext = ctx
  controller = new AbortController()
  if (!acquireLock()) {
    ctx.toast.show({ title: "Another OpenCode window is already reading aloud", variant: "error" })
    return
  }
  heartbeat = window.setInterval(renewal, 1000)
  setPhase("planning")
  primeAudioContext()
  const completion = new Promise<void>((resolve) => { completePlayback = resolve })
  void generateAndPlay(ctx, gen, trimmed, controller.signal)
  return completion
}

async function generateAndPlay(ctx: Context, gen: number, trimmed: string, signal: AbortSignal): Promise<void> {
  try {
    await cancellation
    if (gen !== generation) return
    // Streaming first: playback starts as soon as the first bytes arrive.
    let streamed = false
    try {
      const prepared = await withDeadline(
        (requestSignal) => speakPrepare(ctx, trimmed, requestSignal),
        20_000,
        "A preparação da leitura não respondeu. Tente novamente.",
        signal,
      )
      if (gen !== generation) {
        void speakCancel(ctx, prepared.id)
        return
      }
      streamId = prepared.id
      if (readSettings().tts.engine === "libra") {
        await playPcm(ctx, gen, prepared.url, signal)
        return
      }
      trace(ctx, `stream prepared url=${prepared.url}`)
      const audio = new Audio(prepared.url)
      audio.volume = outputVolume()
      audioEl = audio
      audio.preload = "auto"
      const syncTotal = (): void => {
        if (gen === generation && Number.isFinite(audio.duration) && audio.duration > 0) {
          setTotal(audio.duration)
        }
      }
      audio.addEventListener("loadedmetadata", syncTotal)
      audio.addEventListener("durationchange", syncTotal)
      audio.addEventListener("ended", () => {
        if (gen === generation) finish()
      })
      audio.addEventListener("error", () => {
        const mediaError = audio.error
        trace(ctx, `stream error code=${mediaError?.code} msg=${mediaError?.message}`)
        if (gen === generation) fail(ctx, new Error("The audio could not be played"))
      })
      audio.addEventListener("playing", () => trace(ctx, "event playing"))
      audio.addEventListener("stalled", () => trace(ctx, "event stalled"))
      audio.addEventListener("suspend", () => trace(ctx, "event suspend"))
      while (playbackHold() && !signal.aborted) await playbackHold()
      if (gen !== generation) return
      await audio.play()
      if (gen !== generation) return
      streamed = true
      syncTotal()
      setPhase("speaking")
      startClock(gen)
      trace(
        ctx,
        `play ok ct=${audio.currentTime.toFixed(2)} muted=${audio.muted} vol=${audio.volume} rs=${audio.readyState} dur=${audio.duration}`,
      )
      window.setTimeout(() => {
        trace(
          ctx,
          `t+1s ct=${audio.currentTime.toFixed(2)} paused=${audio.paused} muted=${audio.muted} vol=${audio.volume} rs=${audio.readyState} ns=${audio.networkState} ctx=${waveContext?.state ?? "-"} anal=${analyser ? "yes" : "no"}`,
        )
      }, 1000)
      return
    } catch (reason) {
      if (gen !== generation) return
      if (readSettings().tts.engine === "libra") throw reason
      if (streamed) {
        fail(ctx, reason)
        return
      }
      streamId = null
      trace(ctx, `stream unavailable, falling back to buffer: ${describeError(reason)}`)
      // Streaming unavailable: fall back to a buffered file below.
    }

    const result = await speak(ctx, trimmed, signal)
    if (gen !== generation) return
    if (!result.audioBase64) throw new Error("TTS returned empty audio")
    const bytes = fromBase64(result.audioBase64)
    objectUrl = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || "audio/mpeg" }))
    const audio = new Audio(objectUrl)
    audio.volume = outputVolume()
    audioEl = audio
    audio.preload = "auto"
    audio.addEventListener("loadedmetadata", () => {
      if (gen === generation && Number.isFinite(audio.duration)) setTotal(audio.duration)
    })
    audio.addEventListener("ended", () => {
      if (gen === generation) finish()
    })
    audio.addEventListener("error", () => {
      const mediaError = audio.error
      trace(ctx, `buffered error code=${mediaError?.code} msg=${mediaError?.message}`)
      if (gen === generation) fail(ctx, new Error("The audio could not be played"))
    })
    while (playbackHold() && !signal.aborted) await playbackHold()
    if (gen !== generation) return
    await audio.play()
    if (gen !== generation) return
    if (Number.isFinite(audio.duration)) setTotal(audio.duration)
    setPhase("speaking")
    startClock(gen)
    trace(
      ctx,
      `buffered play ct=${audio.currentTime.toFixed(2)} muted=${audio.muted} vol=${audio.volume} rs=${audio.readyState} ctx=${waveContext?.state ?? "-"}`,
    )
  } catch (reason) {
    if (gen !== generation) return
    fail(ctx, reason)
  }
}

async function playPcm(ctx: Context, gen: number, url: string, signal: AbortSignal): Promise<void> {
  const context = new AudioContext({ sampleRate: 24000 })
  pcmContext = context
  const gain = context.createGain()
  gain.gain.value = outputVolume()
  gain.connect(context.destination)
  pcmGain = gain
  await context.suspend()
  const response = await fetch(url, { signal })
  if (!response.ok || !response.body) throw new Error("Não foi possível abrir o stream Libra.")
  const reader = response.body.getReader()
  const frames = new PcmFrames()
  let next = 0
  let started = false
  let ended = false
  let origin = 0
  let holdPending = false
  const tick = (): void => {
    if (gen !== generation) return
    const hold = playbackHold()
    if (hold && started && !holdPending) {
      holdPending = true
      void context.suspend().then(() => hold).then(async () => {
        holdPending = false
        if (gen === generation && phase() !== "paused") await context.resume()
      }).catch((reason) => { if (gen === generation) fail(ctx, reason) })
    }
    if (started) {
      const seconds = Math.max(0, context.currentTime - origin)
      setElapsed(seconds)
      bars.push({ value: 0.3 + Math.abs(Math.sin(seconds * 7)) * 0.5, start: seconds, end: seconds + 0.05 })
      if (bars.length > 200) bars = bars.slice(-200)
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (gen !== generation) return
      if (done) break
      for (const samples of frames.push(value)) {
        const buffer = context.createBuffer(1, samples.length, 24000)
        const channel = buffer.getChannelData(0)
        for (let index = 0; index < samples.length; index++) channel[index] = samples[index] / 32768
        const node = context.createBufferSource()
        node.buffer = buffer
        node.connect(gain)
        if (!started) { origin = context.currentTime + 0.12; next = origin }
        next = Math.max(next, context.currentTime + 0.02)
        pcmSources.add(node)
        node.onended = () => {
          pcmSources.delete(node)
          node.disconnect()
          if (ended && !pcmSources.size && gen === generation) finish()
        }
        node.start(next)
        next += buffer.duration
        if (!started) {
          while (playbackHold() && !signal.aborted) await playbackHold()
          signal.throwIfAborted()
          if (gen !== generation) return
          await context.resume()
          started = true
          setPhase("speaking")
          trace(ctx, "Libra PCM playback started before generation completed")
        }
      }
    }
    frames.finish()
    ended = true
    setTotal(next - origin)
    if (!pcmSources.size && gen === generation) finish()
  } finally {
    reader.releaseLock()
  }
}

function contextRunning(context: AudioContext): boolean {
  return (context.state as AudioContextState) === "running"
}

function primeAudioContext(): void {
  try {
    waveContext ??= new AudioContext()
    if (waveContext.state !== "running") void waveContext.resume()
  } catch {
    // no audio context available; playback still uses the media element
  }
}

function attachAnalyser(audio: HTMLAudioElement): void {
  try {
    waveContext ??= new AudioContext()
    // A suspended context swallows all sound (the element plays silently).
    // Only reroute the element through Web Audio when the context is running;
    // otherwise leave it on the default output.
    if (!contextRunning(waveContext)) {
      void waveContext.resume()
      if (!contextRunning(waveContext)) {
        mediaNode = null
        analyser = null
        return
      }
    }
    mediaNode = waveContext.createMediaElementSource(audio)
    analyser = waveContext.createAnalyser()
    analyser.fftSize = 256
    mediaNode.connect(analyser)
    analyser.connect(waveContext.destination)
    void waveContext.resume()
  } catch {
    // Waveform is cosmetic; playback continues without it.
    mediaNode = null
    analyser = null
  }
}

async function startSystem(ctx: Context, gen: number, text: string, signal: AbortSignal): Promise<void> {
  try {
    const plan = await speakPlan(ctx, text)
    while (playbackHold() && !signal.aborted) await playbackHold()
    if (gen !== generation) return
    const clean = plan.chunks.join(" ").trim()
    if (!clean) throw new Error("Nothing to read aloud")
    if (!("speechSynthesis" in window)) throw new Error("Speech synthesis is not available")
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(clean)
    utter.volume = outputVolume()
    const voice = pickSystemVoice()
    if (voice) utter.voice = voice
    utter.lang = voice?.lang || "pt-BR"
    utter.rate = Math.min(2, Math.max(0.5, readSettings().tts.rate || 1))
    utter.onstart = () => {
      if (gen !== generation) return
      systemStart = performance.now()
      systemPausedTotal = 0
      setPhase("speaking")
      startSystemClock(gen)
      // Chromium can stop long utterances after ~15s; a no-op pause/resume
      // keeps the engine alive without cutting the text.
      systemKeepAlive = window.setInterval(() => {
        if (!window.speechSynthesis.speaking || window.speechSynthesis.paused) return
        window.speechSynthesis.pause()
        window.speechSynthesis.resume()
      }, 10_000)
    }
    utter.onend = () => {
      if (gen === generation) finish()
    }
    utter.onerror = (event) => {
      if (gen !== generation) return
      const code = (event as SpeechSynthesisErrorEvent).error
      if (code === "canceled" || code === "interrupted") return
      fail(ctx, new Error(code || "Speech synthesis failed"))
    }
    utterance = utter
    window.speechSynthesis.speak(utter)
  } catch (reason) {
    if (gen === generation) fail(ctx, reason)
  }
}

function pickSystemVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices()
  if (!voices.length) return null
  const lang = (navigator.language || "pt-BR").toLowerCase().slice(0, 2)
  return (
    voices.find((voice) => voice.lang.toLowerCase().startsWith(lang)) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith("pt")) ??
    voices[0] ??
    null
  )
}

function startSystemClock(gen: number): void {
  if (clockRunning) return
  clockRunning = true
  const tick = () => {
    if (gen !== generation) {
      clockRunning = false
      return
    }
    if (phase() === "speaking") {
      const seconds = Math.max(0, (performance.now() - systemStart - systemPausedTotal) / 1000)
      setElapsed(seconds)
      const value = 0.25 + Math.abs(Math.sin(seconds * 7)) * 0.55
      bars.push({ value, start: seconds, end: seconds + 0.05 })
      if (bars.length > 200) bars = bars.slice(-200)
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

export function togglePause(): void {
  if (phase() !== "speaking" && playbackHold()) return
  if (pcmContext) {
    const paused = phase() === "speaking"
    if (!paused && phase() !== "paused") return
    const action = paused ? pcmContext.suspend() : pcmContext.resume()
    void action.then(() => setPhase(paused ? "paused" : "speaking"), (reason) => fail(lastContext!, reason))
    return
  }
  if (utterance) {
    if (phase() === "speaking") {
      window.speechSynthesis.pause()
      systemPausedAt = performance.now()
      setPhase("paused")
      return
    }
    if (phase() === "paused") {
      window.speechSynthesis.resume()
      systemPausedTotal += performance.now() - systemPausedAt
      setPhase("speaking")
      return
    }
  }
  const audio = audioEl
  if (!audio) {
    if (phase() === "error" && lastContext) void play(lastContext, lastText)
    return
  }
  if (phase() === "speaking") {
    audio.pause()
    setPhase("paused")
    return
  }
  if (phase() === "paused") {
    void audio.play().then(
      () => setPhase("speaking"),
      (reason) => fail(lastContext!, reason),
    )
    return
  }
  if (phase() === "error" && lastContext) {
    void play(lastContext, lastText)
  }
}

function startClock(gen: number): void {
  if (clockRunning) return
  clockRunning = true
  const levels = new Float32Array(256)
  const tick = () => {
    if (gen !== generation) {
      clockRunning = false
      return
    }
    const audio = audioEl
    if (!audio) {
      clockRunning = false
      return
    }
    setElapsed(audio.currentTime)
    if (Number.isFinite(audio.duration)) setTotal(audio.duration)
    if (analyser) {
      analyser.getFloatTimeDomainData(levels)
      let sum = 0
      for (const value of levels) sum += value * value
      const value = Math.min(1, Math.sqrt(sum / levels.length) * 4)
      bars.push({ value, start: audio.currentTime, end: audio.currentTime + 0.05 })
      if (bars.length > 200) bars = bars.slice(-200)
    } else {
      // No analyser (Web Audio would mute the WebView): animate from the
      // playback clock so the player still breathes while speaking.
      const seconds = audio.currentTime
      const envelope =
        0.34 +
        0.30 * Math.abs(Math.sin(seconds * 6.7)) +
        0.22 * Math.abs(Math.sin(seconds * 11.3 + 1.7)) * Math.abs(Math.cos(seconds * 2.1))
      const value = Math.min(1, envelope)
      bars.push({ value, start: seconds, end: seconds + 0.05 })
      if (bars.length > 200) bars = bars.slice(-200)
    }
    if (audio.ended) {
      finish()
      return
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function finish(): void {
  generation++
  cancelStream()
  releaseLock()
  reset()
  setPhase("idle")
  settlePlayback()
}

function fail(ctx: Context, reason: unknown): void {
  const message = describeError(reason)
  trace(ctx, `fail: ${message}`)
  controller?.abort()
  controller = null
  cancelStream()
  releaseLock()
  releaseAudio()
  setError(message)
  setPhase("error")
  ctx.toast.show({ title: `Read aloud failed: ${message}`, variant: "error" })
  settlePlayback()
}
