import { createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { createSpeechQueue } from "./speech-queue"
import { play, stop, type ReadingSource } from "./player"
import { readSettings } from "./settings-store"
import { errorMessage } from "./error-message"
import { setPlaybackHold } from "./reading-hold"

export interface Reading {
  id: string
  ctx: Context
  source: ReadingSource & { sessionKey: string }
  automatic: boolean
  text?: string
  load?: () => Promise<string>
}

const [state, setState] = createSignal<{ active?: Reading; waiting: readonly Reading[] }>({ waiting: [] })

const queue = createSpeechQueue<Reading>({
  async run(entry, signal) {
    if (entry.automatic && !readSettings().tts.autoSpeak) return
    const text = entry.text ?? await entry.load?.() ?? ""
    signal.throwIfAborted()
    if (entry.automatic && !readSettings().tts.autoSpeak) return
    await play(entry.ctx, text, entry.source)
  },
  stop,
  changed: (active, waiting) => setState({ active, waiting }),
  error: (error, entry) => entry.ctx.toast.show({ title: errorMessage(error), variant: "error" }),
})

export const readingQueue = state
export const enqueueReading = queue.enqueue
export const cancelReadings = queue.cancelWhere
export const clearReadings = queue.clear
export function holdReadings(held: boolean): void {
  setPlaybackHold(held)
  queue.setPaused(held)
}

export function disposeReadings(): void {
  queue.dispose()
  setPlaybackHold(false)
}
