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

function createReadingQueue() {
  const current = createSpeechQueue<Reading>({
    async run(entry, signal) {
      if (entry.automatic && !readSettings().tts.autoSpeak) return
      const text = entry.text ?? await entry.load?.() ?? ""
      signal.throwIfAborted()
      if (entry.automatic && !readSettings().tts.autoSpeak) return
      await play(entry.ctx, text, entry.source)
    },
    stop,
    changed: (active, waiting) => {
      // An old pump can settle after the next setup has already started.
      if (queue === current) setState({ active, waiting })
    },
    error: (error, entry) => entry.ctx.toast.show({ title: errorMessage(error), variant: "error" }),
  })
  return current
}

let queue: ReturnType<typeof createReadingQueue> | undefined

export function initializeReadings(): () => void {
  disposeReadings()
  queue = createReadingQueue()
  const current = queue
  return () => {
    // A late cleanup from an older setup must not stop the new player.
    if (queue === current) disposeReadings()
  }
}

export const readingQueue = state
export const enqueueReading = (entry: Reading): boolean => queue?.enqueue(entry) ?? false
export const cancelReadings = (matches: (entry: Reading) => boolean): void => queue?.cancelWhere(matches)
export const clearReadings = (): void => queue?.clear()
export function holdReadings(held: boolean): void {
  setPlaybackHold(held)
  queue?.setPaused(held)
}

export function disposeReadings(): void {
  const previous = queue
  queue = undefined
  previous?.dispose()
  stop()
  setState({ waiting: [] })
  setPlaybackHold(false)
}
