export interface QueueEntry { id: string }

interface QueueOptions<T> {
  run: (entry: T, signal: AbortSignal) => Promise<void>
  stop: () => void
  changed: (active: T | undefined, waiting: readonly T[]) => void
  error: (error: unknown, entry: T) => void
}

export function createSpeechQueue<T extends QueueEntry>(options: QueueOptions<T>) {
  let waiting: T[] = []
  let active: { entry: T; abort: AbortController } | undefined
  let pumping = false
  let paused = false
  let disposed = false
  const publish = () => options.changed(active?.entry, [...waiting])

  async function pump(): Promise<void> {
    if (pumping || disposed) return
    pumping = true
    try {
      while (!disposed && !paused && waiting.length) {
        const entry = waiting.shift()!
        const abort = new AbortController()
        active = { entry, abort }
        publish()
        let cancelled!: () => void
        const interruption = new Promise<void>((resolve) => { cancelled = resolve })
        abort.signal.addEventListener("abort", cancelled, { once: true })
        try {
          await Promise.race([
            Promise.resolve().then(() => {
              abort.signal.throwIfAborted()
              return options.run(entry, abort.signal)
            }),
            interruption,
          ])
        } catch (error) {
          if (!abort.signal.aborted) options.error(error, entry)
        } finally {
          abort.signal.removeEventListener("abort", cancelled)
          active = undefined
          publish()
        }
      }
    } finally { pumping = false }
  }

  function cancelWhere(matches: (entry: T) => boolean): void {
    waiting = waiting.filter((entry) => !matches(entry))
    if (active && matches(active.entry)) {
      active.abort.abort()
      options.stop()
    }
    publish()
  }

  return {
    enqueue(entry: T): boolean {
      if (disposed || active?.entry.id === entry.id || waiting.some((item) => item.id === entry.id)) return false
      if (waiting.length >= 100) throw new Error("A fila de leitura está cheia. Cancele algumas leituras antes de adicionar outras.")
      waiting.push(entry)
      publish()
      void pump()
      return true
    },
    cancelWhere,
    setPaused(value: boolean) {
      paused = value
      if (!paused) void pump()
    },
    clear() { cancelWhere(() => true) },
    dispose() { disposed = true; cancelWhere(() => true) },
  }
}
