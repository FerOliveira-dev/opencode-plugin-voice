import { createEffect, createRoot } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { selectedMessageText, type MessageLite } from "../service"
import { playerPhase, type ReadingSource } from "./player"
import { enqueueReading, readingQueue, cancelReadings, type Reading } from "./read-queue"
import { errorMessage } from "./error-message"

const CLASS = "opencode-to-speech-message-read"
const INLINE_ACTIONS = "opencode-to-speech-inline-read-actions"
const SPEAKER = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m11 5-6 4H2v6h3l6 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>'
const STOP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>'
const LOADING = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" opacity="0.2"/><circle class="opencode-to-speech-read-spinner" cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="42 15"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor"/></svg>'
const QUEUED = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'

export function matchesReadingSource(partID: string, source: ReadingSource | null): boolean {
  if (!source) return false
  if (source.partID) return source.partID === partID
  const match = /^(.*):text:\d+$/.exec(partID)
  return match?.[1] === source.messageID
}

export function installMessageButtons(ctx: Context): () => void {
  return createRoot((dispose) => {
    const update = () => {
      const sessionKey = ctx.sessions.current()?.key
      const queue = readingQueue()
      const phase = playerPhase()
      document.querySelectorAll<HTMLButtonElement>(`.${CLASS}`).forEach((button) => {
        const partID = button.dataset.voicePart ?? ""
        const matches = (entry: Reading) => entry.source.sessionKey === sessionKey && matchesReadingSource(partID, entry.source)
        const playing = Boolean(queue.active && matches(queue.active))
        const queued = queue.waiting.some(matches)
        const loading = playing && phase !== "speaking" && phase !== "paused"
        const label = playing ? loading ? "Cancelar preparação da leitura" : "Parar leitura" : queued ? "Na fila de leitura. Clique para cancelar" : "Ouvir esta resposta"
        const icon = playing ? loading ? "loading" : "stop" : queued ? "queued" : "speaker"
        if (button.dataset.voiceIcon !== icon) {
          button.innerHTML = icon === "loading" ? LOADING : icon === "stop" ? STOP : icon === "queued" ? QUEUED : SPEAKER
          button.dataset.voiceIcon = icon
        }
        button.title = label
        button.setAttribute("aria-label", label)
        button.setAttribute("aria-pressed", String(playing || queued))
        button.setAttribute("aria-busy", String(playing && loading))
      })
    }
    const scan = () => {
      document.querySelectorAll<HTMLElement>('[data-component="text-part"][data-timeline-part-id]').forEach((part) => {
        const partID = part.dataset.timelinePartId
        if (!partID || !/:text:\d+$/.test(partID)) return
        const wrapper = part.querySelector<HTMLElement>('[data-slot="text-part-copy-wrapper"]')
        const copy = wrapper?.querySelector(`button:not(.${CLASS})`)
        let inline = part.querySelector<HTMLElement>(`.${INLINE_ACTIONS}`)
        const existing = part.querySelector<HTMLButtonElement>(`.${CLASS}`)
        let target = copy
        while (target?.parentElement && target.parentElement !== wrapper) target = target.parentElement
        if (copy && inline) {
          if (existing) target!.after(existing)
          inline.remove()
          inline = null
        }
        if (!copy && !inline) {
          inline = document.createElement("div")
          inline.className = INLINE_ACTIONS
          part.appendChild(inline)
        }
        if (existing?.dataset.voicePart === partID) {
          if (target && target.nextElementSibling !== existing) target.after(existing)
          if (!target && existing.parentElement !== inline) inline!.appendChild(existing)
          return
        }
        existing?.remove()
        const button = document.createElement("button")
        button.type = "button"
        button.className = CLASS
        button.dataset.voicePart = partID
        button.addEventListener("mousedown", (event) => event.preventDefault())
        button.addEventListener("click", () => {
          const currentSession = ctx.sessions.current()
          if (!currentSession || !button.isConnected) return
          const matches = (entry: Reading) => entry.source.sessionKey === currentSession.key && matchesReadingSource(partID, entry.source)
          const queue = readingQueue()
          if ((queue.active && matches(queue.active)) || queue.waiting.some(matches)) {
            cancelReadings(matches)
            return
          }
          const sessionID = currentSession.id
          const sessionKey = currentSession.key
          const client = currentSession.server.client
          const messageID = /^(.*):text:\d+$/.exec(partID)![1]!
          try {
            enqueueReading({
              id: `${sessionKey}|${partID}`, ctx, source: { sessionKey, messageID, partID }, automatic: false,
              load: async () => {
                // Read the message by id, not from the compaction context window:
                // replies older than the last compaction are no longer in it.
                const message = await client.session.message.get({ sessionID, messageID })
                const found = message.type === "assistant" ? selectedMessageText(message as MessageLite, partID) : undefined
                if (!found || found.messageID !== messageID) throw new Error("A resposta selecionada não está disponível para leitura.")
                return found.text
              },
            })
          } catch (error) { ctx.toast.show({ title: errorMessage(error), variant: "error" }) }
        })
        if (target) target.after(button)
        if (!target) inline!.appendChild(button)
      })
      update()
    }
    const observer = new MutationObserver(scan)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-timeline-part-id"] })
    scan()
    createEffect(update)
    return () => {
      observer.disconnect()
      document.querySelectorAll(`.${CLASS}`).forEach((button) => button.remove())
      document.querySelectorAll(`.${INLINE_ACTIONS}`).forEach((element) => element.remove())
      dispose()
    }
  })
}
