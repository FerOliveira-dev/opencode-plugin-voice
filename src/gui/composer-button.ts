import { createEffect, createRoot, createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { transcribe as transcribeRpc } from "./client"
import { Recorder, toBase64 } from "./recorder"
import { errorMessage } from "./error-message"
import { decodeSegments } from "./audio-segments"
import { saveDraft, pendingDrafts, deleteDraft, type VoiceDraft } from "./draft-store"
import { transcribeDraft, waitForRetry } from "./transcription-job"
import { draftComposer, submitComposer, visibleComposerForm } from "./composer-submit"
import { withDeadline } from "./deadline"
import { holdReadings } from "./read-queue"
import { readSettings } from "./settings-store"

// Keep the dictation controls in the composer's action row, including when
// the host remounts the composer during a tab switch.

const ACTIONS_SELECTOR = '[data-slot="composer-actions"]'
const ATTACHMENTS_SELECTOR = '[data-component="composer-attachments"], [data-slot="composer-attachments"]'
const CONTROLS_CLASS = "opencode-to-speech-dictation"

const MIC = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`
const ARROW = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>`
const LOADING = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" opacity=".25"/><circle class="opencode-to-speech-read-spinner" cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="42 15"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor"/></svg>`

const [ready, setReady] = createSignal(false)

/** True once the mic button is sitting inside a composer. */
export function composerReady(): boolean {
  return ready()
}

interface DictationState {
  recorder: Recorder | null
  draft: VoiceDraft | null
  lastError: string
}

const state: DictationState = {
  recorder: null,
  draft: null,
  lastError: "",
}

let starting = false
let finishing = false
let progress = ""
let canCancel = false
let disposed = false
let controller: AbortController | null = null
let saveQueue = Promise.resolve()
let lastCheckpoint = 0

function persist(draft: VoiceDraft): Promise<void> {
  const snapshot = { ...draft, texts: [...draft.texts] }
  const write = saveQueue.catch(() => undefined).then(() => saveDraft(snapshot))
  saveQueue = write
  return write
}

function isRecording(): boolean {
  return state.recorder?.recording ?? false
}

let refreshControls = () => {}
let updateRecordingLevel = (_level: number) => {}

function showProgress(message: string): void {
  progress = message
  refreshControls()
}

function cancelTranscription(): void {
  if (!canCancel || !controller || controller.signal.aborted) return
  controller.abort(new Error("Transcrição cancelada. O áudio foi mantido."))
  showProgress("Cancelando…")
}

function composerActions(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(ACTIONS_SELECTOR)]
    .find((element) => element.getClientRects().length && !element.closest('[hidden], [aria-hidden="true"]'))
}

export function dictationTarget(ctx: Context): string | undefined {
  const session = ctx.sessions.current()
  if (session) return session.key
  const tab = ctx.tabs.list().find((item) => item.active && !item.session)
  if (tab) return `draft:${tab.key}`
}

export async function recoverDictation(ctx: Context): Promise<void> {
  const key = dictationTarget(ctx)
  if (!key || state.draft || state.recorder || starting || finishing || disposed) return
  try {
    const drafts = await pendingDrafts(String(key))
    if (disposed || state.draft || state.recorder || starting || finishing || dictationTarget(ctx) !== key) return
    const draft = drafts[0]
    if (!draft) return
    state.draft = draft
    state.lastError = ""
    refreshControls()
  } catch (error) {
    ctx.toast.show({ title: `Não foi possível abrir o backup local: ${errorMessage(error)}`, variant: "error" })
  }
}

async function startDictation(ctx: Context): Promise<void> {
  if (disposed || !readSettings().enabled || state.recorder || state.draft || starting || finishing) return
  const sessionKey = dictationTarget(ctx)
  if (!sessionKey) return
  if (!composerActions()) {
    ctx.toast.show({ title: "Campo de mensagem não encontrado", variant: "error" })
    return
  }
  starting = true
  holdReadings(true)
  refreshControls()
  const recorder = new Recorder()
  try {
    const draft: VoiceDraft = {
      id: crypto.randomUUID(), sessionKey: String(sessionKey), createdAt: Date.now(),
      raw: new Blob(), seconds: 0, texts: [], inserted: false,
    }
    await persist(draft)
    state.draft = draft
    lastCheckpoint = performance.now()
    await recorder.start((level) => updateRecordingLevel(level), (result) => {
      draft.raw = result.raw
      draft.seconds = result.seconds
      if (performance.now() - lastCheckpoint < 5000 || disposed) return
      lastCheckpoint = performance.now()
      void persist(draft).catch((error) => {
        if (disposed) return
        ctx.toast.show({ title: `Backup local falhou; gravação será interrompida e mantida na memória: ${errorMessage(error)}`, variant: "error" })
        void finishDictation(ctx, false)
      })
    }, () => {
      if (disposed) return
      ctx.toast.show({ title: "O microfone foi interrompido. Vou preservar o áudio capturado.", variant: "error" })
      void finishDictation(ctx, false)
    })
    state.recorder = recorder
  } catch (error) {
    if (state.draft && !state.draft.raw.size) {
      void deleteDraft(state.draft.id).catch(() => undefined)
      state.draft = null
    }
    ctx.toast.show({
      title: `Não foi possível iniciar a gravação com backup local: ${errorMessage(error)}`,
      variant: "error",
    })
    return
  } finally {
    starting = false
    if (!disposed) holdReadings(!!state.recorder)
    refreshControls()
  }
  if (disposed || !readSettings().enabled) {
    await finishDictation(ctx, false)
    return
  }
  refreshControls()
}

async function finishDictation(ctx: Context, send = true, submit = false): Promise<void> {
  const recorder = state.recorder
  if (!state.draft || finishing || starting) return
  const draft = state.draft
  const session = ctx.sessions.current()
  if (send && (draft.sendAttempted || dictationTarget(ctx) !== draft.sessionKey)) return
  const composer = ctx.screen.current()?.composer
  const form = submit ? visibleComposerForm() : null
  const needsComposer = !draft.promptID && (draft.inserted || !form || !composer || !!composer.text().trim()
    || !!form.querySelector(`${ATTACHMENTS_SELECTOR}, [data-action="composer-exit-shell"]`)
    || !!session?.server.data.session.get(session.id)?.revert)
  const background = submit && session && !needsComposer
  const model = background ? composer?.model() : undefined
  const agent = background ? session.server.data.session.get(session.id)?.agent : undefined
  draft.submitIntent = submit
  finishing = true
  if (!disposed) holdReadings(true)
  controller = new AbortController()
  const signal = controller.signal
  state.lastError = ""
  canCancel = send && !draft.inserted
  showProgress(canCancel ? "Transcrevendo…" : send ? "Enviando…" : "Salvando áudio…")
  try {
    if (recorder) {
      const result = await recorder.stop()
      draft.raw = result.raw
      draft.seconds = result.seconds
      state.recorder = null
    }
    // Finish saving the final recording even if the user cancels during stop().
    await withDeadline(() => persist(draft), 10_000, "O armazenamento local não respondeu. O áudio continua na memória.")
    signal.throwIfAborted()
    if (!send || (draft.inserted && !submit)) return
    const segments = await withDeadline(() => decodeSegments(draft.raw), 15_000, "Não foi possível preparar o áudio a tempo. Tente novamente.", signal)
    const text = await transcribeDraft(draft, segments, {
      save: (value) => withDeadline(() => persist(value), 10_000, "O armazenamento local não respondeu.", signal),
      transcribe: (audio, parent) => withDeadline(async (requestSignal) =>
        (await transcribeRpc(ctx, toBase64(audio), "wav", requestSignal)).text,
      45_000, "O serviço não respondeu em 45 segundos. Tente novamente.", parent),
      wait: waitForRetry,
      progress: (completed, total, attempt) => {
        showProgress(total > 1
          ? `Transcrevendo… ${Math.min(completed + 1, total)}/${total}`
          : attempt > 1 ? "Tentando novamente…" : "Transcrevendo…")
      },
    }, signal)
    if (disposed) return
    signal.throwIfAborted()
    if (!text.trim()) throw new Error("Nenhuma fala reconhecida. Tente novamente ou descarte a gravação.")
    canCancel = false
    showProgress(submit ? "Enviando…" : "Inserindo texto…")
    if (background) {
      // Reuse the same id when admission succeeded but the response was lost.
      draft.promptID ??= `msg_${crypto.randomUUID()}`
      await withDeadline(() => persist(draft), 10_000, "O armazenamento local não respondeu.", signal)
      await withDeadline((requestSignal) => session.server.client.session.prompt({
        sessionID: session.id,
        id: draft.promptID,
        text,
        delivery: "queue",
        metadata: {
          ...(agent && { agent }),
          ...(model && { model: { providerID: model.providerID, modelID: model.modelID, ...(model.variant && { variant: model.variant }) } }),
        },
      }, { signal: requestSignal }), 20_000, "Envio não confirmado. Você pode tentar novamente sem duplicar a mensagem.", signal)
    } else {
      if (dictationTarget(ctx) !== draft.sessionKey) {
        throw new Error(submit
          ? "A transcrição está salva. Volte à conversa original para enviar junto com o rascunho."
          : "A transcrição está salva. Volte à conversa original para inserir o texto.")
      }
      const currentForm = visibleComposerForm()
      const editor = ctx.screen.current()?.composer ?? draftComposer(currentForm)
      if (!editor) throw new Error("Campo de mensagem indisponível. O áudio foi mantido.")
      if (!draft.inserted) {
        editor.insert(text)
        editor.focus()
        draft.inserted = true
        await withDeadline(() => persist(draft), 10_000, "O texto foi inserido, mas o armazenamento local não respondeu.", signal)
      }
      if (submit) await submitComposer({
        draft, transcript: text, composer: editor,
        sessionKey: () => dictationTarget(ctx),
        accepted: session ? undefined : () => {
          const created = ctx.sessions.current()
          return !!created && !created.pending && `draft:${created.tab}` === draft.sessionKey
        },
        save: (value) => withDeadline(() => persist(value), 10_000, "O armazenamento local não respondeu.", signal), form: visibleComposerForm, signal,
      })
    }
    await withDeadline(() => deleteDraft(draft.id), 10_000, "Não foi possível apagar a cópia local a tempo.", signal)
    state.draft = null
  } catch (error) {
    if (disposed || signal.aborted) return
    ctx.toast.show({
      title: `O áudio foi mantido: ${errorMessage(error)}`,
      variant: "error",
    })
    state.lastError = errorMessage(error)
  } finally {
    if (recorder) {
      const snapshot = recorder.snapshot()
      if (snapshot.raw.size > draft.raw.size) {
        draft.raw = snapshot.raw
        draft.seconds = snapshot.seconds
      }
      state.recorder = null
    }
    controller = null
    finishing = false
    canCancel = false
    progress = ""
    if (!disposed) holdReadings(false)
    refreshControls()
  }
}

/** True while a dictation is being recorded. */
export function dictationActive(ctx: Context): boolean {
  return isRecording() && state.draft?.sessionKey === dictationTarget(ctx)
}

async function cancelRecording(ctx: Context): Promise<void> {
  if (!readSettings().enabled || starting || finishing) return
  const recorder = state.recorder
  const draft = state.draft
  finishing = true
  state.recorder = null
  refreshControls()
  try {
    try { await recorder?.discard() } catch { /* Still remove the backup if stopping the device failed. */ }
    // Final dataavailable/checkpoint writes must settle before deleting the backup.
    await saveQueue.catch(() => undefined)
    if (draft) await deleteDraft(draft.id)
    if (state.draft?.id === draft?.id) state.draft = null
    state.lastError = ""
  } catch (error) {
    state.lastError = `Não foi possível apagar a cópia local: ${errorMessage(error)}`
    if (!disposed) ctx.toast.show({ title: state.lastError, variant: "error" })
  } finally {
    finishing = false
    if (!disposed) holdReadings(false)
    refreshControls()
  }
}

/** An explicit cancellation removes the recording and its local recovery copy. */
export function discardDictation(ctx: Context): void {
  if (finishing || state.draft?.sessionKey !== dictationTarget(ctx)) return
  void cancelRecording(ctx)
}

/** Starts or stops dictation. Wired to the mic button, the pill and the command. */
export async function toggleDictation(ctx: Context, submit = false): Promise<void> {
  if (!readSettings().enabled || starting || finishing) return
  if (isRecording()) {
    await finishDictation(ctx, true, submit)
    return
  }
  if (state.draft) return
  const sessionKey = dictationTarget(ctx)
  await recoverDictation(ctx)
  if (state.draft || dictationTarget(ctx) !== sessionKey) return
  await startDictation(ctx)
}

/** Reattach the same controls when the host replaces the composer. */
export function installComposerButton(ctx: Context): () => void {
  if (!document.body) return () => undefined
  disposed = false
  const controls = document.createElement("div")
  controls.className = CONTROLS_CLASS
  controls.setAttribute("role", "group")
  controls.setAttribute("aria-label", "Ditado")
  const button = (action: string, label: string, icon: string, run: () => void) => {
    const element = document.createElement("button")
    element.type = "button"
    element.dataset.action = action
    element.title = label
    element.setAttribute("aria-label", label)
    element.innerHTML = icon
    element.addEventListener("click", (event) => {
      event.stopPropagation()
      run()
    })
    controls.append(element)
    return element
  }
  const mic = button("voice-mic", "Ditar", MIC, () => {
    if (state.draft && state.draft.sessionKey === dictationTarget(ctx)) {
      discardDictation(ctx)
    } else {
      void toggleDictation(ctx)
    }
  })
  mic.className = "opencode-to-speech-mic"
  let micLevel = 0
  updateRecordingLevel = (level) => {
    if (!mic.hasAttribute("data-recording")) return
    const target = Math.min(1, Math.max(0, (level - 0.01) * 14))
    micLevel += (target - micLevel) * (target > micLevel ? 0.45 : 0.15)
    mic.style.setProperty("--voice-mic-level", micLevel.toFixed(3))
  }
  const retry = button("voice-retry", "Tentar novamente", "", () => void finishDictation(ctx, true, !!state.draft?.submitIntent))
  const done = button("voice-transcribe", "Só transcrever", "✓", () => {
    if (finishing) cancelTranscription()
    else void finishDictation(ctx)
  })
  const send = button("voice-send", "Transcrever e enviar mensagem (Enter)", ARROW, () => {
    if (finishing) cancelTranscription()
    else void finishDictation(ctx, true, true)
  })
  const status = document.createElement("span")
  status.className = "opencode-to-speech-dictation-status"
  status.setAttribute("role", "status")
  controls.append(status)

  const scan = (): void => {
    const actions = composerActions()
    if (actions && controls.parentElement !== actions) actions.append(controls)
    if (!actions) controls.remove()
    setReady(!!actions)
  }
  const render = () => {
    const activeSessionKey = dictationTarget(ctx)
    const draft = state.draft
    const belongsHere = !!draft && draft.sessionKey === activeSessionKey
    const recording = belongsHere && !finishing && isRecording()
    const busy = belongsHere && finishing && !!progress
    const recovery = belongsHere && !starting && !finishing && !recording
    mic.hidden = busy
    mic.toggleAttribute("data-recording", recording)
    mic.toggleAttribute("data-saved", recovery)
    if (!recording) {
      micLevel = 0
      mic.style.removeProperty("--voice-mic-level")
    }
    mic.disabled = starting || finishing || (!!draft && !belongsHere)
    let micLabel = "Ditar"
    if (recording) micLabel = "Gravando. Clique para cancelar e descartar"
    else if (recovery) micLabel = "Descartar áudio salvo"
    else if (draft && !belongsHere) micLabel = "Volte à conversa original para continuar o ditado"
    mic.title = micLabel
    mic.setAttribute("aria-label", micLabel)
    retry.hidden = !recovery
    retry.disabled = !!draft && (!!draft.sendAttempted || (draft.inserted && !draft.submitIntent))
    const retryLabel = draft?.submitIntent ? "Tentar e enviar" : "Tentar novamente"
    if (retry.textContent !== retryLabel) retry.textContent = retryLabel
    retry.setAttribute("aria-label", retryLabel)
    retry.title = state.lastError || retryLabel
    for (const action of [done, send]) {
      const loading = busy && !!draft?.submitIntent === (action === send)
      action.hidden = !recording && !loading
      action.disabled = loading && (!canCancel || !!controller?.signal.aborted)
      if (action.hasAttribute("data-loading") !== loading) {
        action.innerHTML = loading ? LOADING : action === send ? ARROW : "✓"
        action.toggleAttribute("data-loading", loading)
      }
      let label = action === send ? "Transcrever e enviar mensagem (Enter)" : "Só transcrever"
      if (loading) label = action.disabled ? progress : `${progress} Clique para cancelar`
      action.title = label
      action.setAttribute("aria-label", label)
    }
    if (recording) send.setAttribute("aria-keyshortcuts", "Enter")
    else send.removeAttribute("aria-keyshortcuts")
    const label = recording ? "Gravando" : busy ? progress : recovery
      ? draft?.sendAttempted ? "Confira o chat" : "Áudio mantido" : ""
    if (status.textContent !== label) status.textContent = label
  }
  refreshControls = render
  const disposeRender = createRoot((dispose) => {
    createEffect(() => {
      const enabled = readSettings().enabled
      controls.hidden = !enabled
      if (!enabled) {
        controller?.abort(new Error("O plugin de voz está desativado. O áudio foi mantido."))
        if (state.recorder && !finishing) void finishDictation(ctx, false)
      }
      render()
    })
    return dispose
  })

  const observer = new MutationObserver(scan)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "aria-hidden"] })
  scan()
  render()

  let handledEnter = false
  const onEnter = (event: KeyboardEvent) => {
    if (!readSettings().enabled) return
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.repeat && handledEnter) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (event.defaultPrevented || event.repeat || starting || finishing) return
    if (document.querySelector('dialog[open], [role="dialog"]:not([aria-hidden="true"]), [role="menu"]:not([aria-hidden="true"])')) return
    const target = event.target
    const form = visibleComposerForm()
    if (!form || !form.contains(send) || form.querySelector('[data-action="composer-exit-shell"]')) return
    if (target !== document.body && (!(target instanceof Element) || !form.contains(target))) return
    if (target instanceof Element && target.closest('a, select, [role="option"], [role="combobox"][aria-expanded="true"]')) return
    // Preserve keyboard activation of the other voice action, but take Enter
    // before a focused native composer button can open its picker.
    if (target instanceof Node && done.contains(target)) return
    const recording = dictationActive(ctx)
    if (!recording) {
      if (state.draft || state.recorder || !dictationTarget(ctx)) return
      const editor = form.querySelector<HTMLElement>('[data-component="composer-editor"]')
      if (!editor?.isContentEditable || editor !== document.activeElement || !(target instanceof Node) || !editor.contains(target)) return
      const composer = ctx.screen.current()?.composer ?? draftComposer(form)
      if (!composer || composer.text().trim() || editor.textContent?.trim() || form.querySelector(ATTACHMENTS_SELECTOR)) return
    }
    event.preventDefault()
    event.stopPropagation()
    handledEnter = true
    if (recording) void finishDictation(ctx, true, true)
    else void toggleDictation(ctx)
  }
  const releaseEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter") handledEnter = false
  }
  window.addEventListener("keydown", onEnter, true)
  window.addEventListener("keyup", releaseEnter, true)

  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (!state.recorder && !finishing) return
    event.preventDefault()
    event.returnValue = ""
  }
  window.addEventListener("beforeunload", beforeUnload)

  return () => {
    disposed = true
    refreshControls = () => {}
    updateRecordingLevel = () => {}
    controller?.abort(new Error("Plugin recarregado; áudio mantido."))
    disposeRender()
    observer.disconnect()
    window.removeEventListener("keydown", onEnter, true)
    window.removeEventListener("keyup", releaseEnter, true)
    window.removeEventListener("beforeunload", beforeUnload)
    const recorder = state.recorder
    const draft = state.draft
    if (recorder && draft && !finishing) {
      void recorder.stop().then(async (result) => {
        draft.raw = result.raw
        draft.seconds = result.seconds
        await persist(draft)
      }).catch(() => undefined)
    }
    state.recorder = null
    controls.remove()
    setReady(false)
  }
}
