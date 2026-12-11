import type { VoiceDraft } from "./draft-store"

interface SubmitOptions {
  draft: VoiceDraft
  transcript: string
  composer: { text(): string }
  sessionKey(): string | undefined
  save(draft: VoiceDraft): Promise<void>
  form(): HTMLFormElement | null
  accepted?(): boolean
  signal: AbortSignal
}

async function waitFor(check: () => boolean, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (check()) return
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearInterval(interval)
      clearTimeout(timeout)
      signal.removeEventListener("abort", aborted)
    }
    const aborted = () => { cleanup(); reject(signal.reason) }
    const interval = setInterval(() => {
      if (!check()) return
      cleanup()
      resolve()
    }, 25)
    const timeout = setTimeout(() => { cleanup(); reject(new Error("Não confirmei o envio. Confira o chat antes de enviar novamente. O áudio continua salvo.")) }, 2500)
    signal.addEventListener("abort", aborted, { once: true })
  })
}

export function visibleComposerForm(): HTMLFormElement | null {
  const forms = [...document.querySelectorAll<HTMLFormElement>('form[data-component="composer"]')]
    .filter((form) => form.getClientRects().length > 0 && !form.closest('[hidden], [aria-hidden="true"]'))
  return forms.length === 1 ? forms[0]! : null
}

export function draftComposer(form: HTMLFormElement | null) {
  const editor = form?.querySelector<HTMLElement>('[data-component="composer-editor"]')
  if (!editor?.isContentEditable) return
  return {
    text: () => editor.innerText,
    focus: () => editor.focus(),
    insert(text: string) {
      editor.focus()
      if (document.activeElement !== editor) {
        throw new Error("Não foi possível focar o campo de mensagem. O áudio foi mantido.")
      }
      if (!editor.innerText.trim() && !editor.querySelector('[data-mention], [contenteditable="false"]')) {
        const selection = document.getSelection()
        const range = document.createRange()
        range.selectNodeContents(editor)
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      if (!document.execCommand("insertText", false, text)) {
        throw new Error("Não foi possível inserir a transcrição. O áudio foi mantido.")
      }
    },
  }
}

export async function submitComposer(options: SubmitOptions): Promise<void> {
  const { draft, composer, signal } = options
  if (draft.sendAttempted) throw new Error("O envio deste áudio já foi acionado. Confira o chat para não duplicar a mensagem.")
  if (options.sessionKey() !== draft.sessionKey) throw new Error("A conversa mudou. O texto não foi enviado.")
  await waitFor(() => composer.text().includes(options.transcript), signal)
  const form = options.form()
  const button = form?.querySelector<HTMLButtonElement>('[data-action="composer-submit"]')
  if (!form || !button || button.disabled) throw new Error("O texto está no campo, mas o envio do OpenCode não está disponível. O áudio foi mantido.")
  if (form.querySelector('[data-action="composer-exit-shell"]')) throw new Error("Saia do modo shell para enviar a transcrição como mensagem.")
  if (options.sessionKey() !== draft.sessionKey || !form.isConnected) throw new Error("A conversa mudou. O texto não foi enviado.")
  draft.sendAttempted = true
  // Persist before handing off: an uncertain submission must never be retried automatically.
  await options.save(draft)
  signal.throwIfAborted()
  if (options.sessionKey() !== draft.sessionKey || !form.isConnected) {
    draft.sendAttempted = false
    await options.save(draft)
    throw new Error("A conversa mudou. O texto não foi enviado.")
  }
  // The installed app handles this form through controller.submit(), not the stop button.
  form.requestSubmit()
  await waitFor(() => (options.sessionKey() === draft.sessionKey && composer.text().trim() === "") || !!options.accepted?.(), signal)
}
