import type { VoiceDraft } from "./draft-store"
import type { AudioSegment } from "./audio-segments"
import { errorMessage } from "./error-message"

interface JobDependencies {
  save(draft: VoiceDraft): Promise<void>
  transcribe(audio: Uint8Array, signal: AbortSignal): Promise<string>
  progress(completed: number, total: number, attempt: number): void
  wait(milliseconds: number, signal: AbortSignal): Promise<void>
}

export const waitForRetry = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const aborted = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => { signal.removeEventListener("abort", aborted); resolve() }, milliseconds)
    signal.addEventListener("abort", aborted, { once: true })
  })

export async function transcribeDraft(
  draft: VoiceDraft,
  segments: AudioSegment[],
  dependencies: JobDependencies,
  signal: AbortSignal,
): Promise<string> {
  await dependencies.save(draft)
  for (let index = draft.texts.length; index < segments.length; index++) {
    signal.throwIfAborted()
    let text = ""
    for (let attempt = 1; attempt <= 3; attempt++) {
      signal.throwIfAborted()
      dependencies.progress(index, segments.length, attempt)
      try {
        text = await dependencies.transcribe(segments[index]!.audio, signal)
        break
      } catch (error) {
        signal.throwIfAborted()
        const message = errorMessage(error)
        if (message.includes("audio_no_voice")) break
        const transient = /HTTP (408|429|5\d\d)|timed?\s?out|timeout|fetch failed|failed to fetch|network|connection|conexão/i.test(message)
        if (!transient || attempt === 3) throw error
        await dependencies.wait(attempt * 1500, signal)
      }
    }
    signal.throwIfAborted()
    draft.texts.push(text.trim())
    await dependencies.save(draft)
    dependencies.progress(index + 1, segments.length, 1)
  }
  return draft.texts.filter(Boolean).join(" ")
}
