import {
  Plugin,
  Command,
  SettingsPage,
  ComposerPill,
  Style,
  Slot,
  createKeyed,
  type Context,
} from "@opencode/plugin/gui"
import { createEffect, onCleanup } from "solid-js"
import { lastAssistantText as fetchLastAssistantText } from "./gui/client"
import { installComposerButton, toggleDictation, composerReady, dictationActive, dictationTarget, discardDictation, recoverDictation } from "./gui/composer-button"
import { loadSettings, readSettings, saveSettings, setHostContext } from "./gui/settings-store"
import { installMessageButtons } from "./gui/message-button"
import { playerActive, stop, togglePause } from "./gui/player"
import { createAutoRead, subscribeOpenServers } from "./gui/auto-read"
import { enqueueReading, readingQueue, cancelReadings, clearReadings, initializeReadings } from "./gui/read-queue"
import { VoiceSettingsPage } from "./gui/settings-page"
import css from "./gui.css?inline"

async function readLast(ctx: Context, sessionID: string, sessionKey: string): Promise<void> {
  try {
    const found = await fetchLastAssistantText(ctx, sessionID)
    enqueueReading({ id: `${sessionKey}|${found.messageID}|full`, ctx, source: { sessionKey, messageID: found.messageID }, automatic: false, text: found.text })
  } catch {
    ctx.toast.show({ title: "No assistant reply to read yet", variant: "error" })
  }
}

export default Plugin.define({
  i18n: {
    en: {
      "command.dictate": "Dictate a message",
      "command.dictate-and-send": "Dictate and send a message",
      "command.read-aloud": "Read the last reply aloud",
      "command.pause-resume": "Pause or resume read-aloud",
      "command.toggle-autospeak": "Toggle auto read-aloud",
      "settings.title": "Voice",
      "settings.description":
        "Dictation (STT) and read-aloud (TTS) for the composer and session replies.",
      "pill.dictate": "Dictate",
    },
  },
  setup(ctx) {
    const cleanupReadings = initializeReadings()
    onCleanup(cleanupReadings)
    setHostContext(ctx)
    void loadSettings(ctx)

    const uninstallMic = installComposerButton(ctx)
    onCleanup(uninstallMic)
    createKeyed(
      () => dictationTarget(ctx),
      () => void recoverDictation(ctx),
    )
    createEffect(() => {
      if (readSettings().enabled) onCleanup(installMessageButtons(ctx))
    })

    const autoRead = createAutoRead({
      sessions: () => ctx.sessions.list().map((session) => ({ key: session.key, id: session.id, serverID: session.server.id })),
      enabled: () => readSettings().enabled && readSettings().tts.autoSpeak,
      enqueue: (session, text) => {
        const partID = `${text.assistantMessageID}:text:${text.ordinal}`
        return enqueueReading({
          id: `${session.key}|${partID}`, ctx,
          source: { sessionKey: session.key, messageID: text.assistantMessageID, partID },
          automatic: true, text: text.text,
        })
      },
      onError: () => ctx.toast.show({ title: "Não foi possível adicionar esta resposta à fila de leitura.", variant: "error" }),
    })
    createEffect(() => {
      // The host removes data listeners when this effect is cleaned up.
      // Register again even when the server is the same but its tabs changed.
      subscribeOpenServers(ctx.sessions.list(), autoRead, onCleanup)
    })
    createEffect(() => {
      if (!readSettings().enabled) {
        clearReadings()
        stop()
        return
      }
      if (!readSettings().tts.autoSpeak) cancelReadings((entry) => entry.automatic)
    })
    onCleanup(() => {
      autoRead.dispose()
    })

    ctx.add(Command, () => ({
      id: "dictate",
      title: ctx.t("command.dictate"),
      enabled: readSettings().enabled,
      run: () => void toggleDictation(ctx),
    }))
    ctx.add(Command, () => ({
      id: "dictate-and-send",
      title: ctx.t("command.dictate-and-send"),
      section: "prompt" as const,
      bind: "mod+shift+u",
      editable: true as const,
      enabled: readSettings().enabled && composerReady() && !!dictationTarget(ctx),
      run: () => void toggleDictation(ctx, true),
    }))
    ctx.add(Command, () => ({
      id: "read-aloud",
      title: ctx.t("command.read-aloud"),
      enabled: readSettings().enabled,
      run: () => {
        const session = ctx.sessions.current()
        if (session) void readLast(ctx, session.id, session.key)
      },
    }))
    ctx.add(Command, () => ({
      id: "pause-resume",
      title: ctx.t("command.pause-resume"),
      enabled: readSettings().enabled,
      run: () => togglePause(),
    }))
    ctx.add(Command, () => ({
      id: "toggle-autospeak",
      title: ctx.t("command.toggle-autospeak"),
      bind: readSettings().tts.autoSpeakShortcut,
      editable: true as const,
      enabled: readSettings().enabled,
      run: () => void toggleAutoSpeak(),
    }))

    async function toggleAutoSpeak(): Promise<void> {
      const next = readSettings()
      const autoSpeak = !next.tts.autoSpeak
      await saveSettings(ctx, { ...next, tts: { ...next.tts, autoSpeak } })
      if (readSettings().tts.autoSpeak === autoSpeak) ctx.toast.show({ title: autoSpeak ? "Leitura automática ligada" : "Leitura automática desligada", variant: "success" })
    }

    ctx.add(Slot, {
      at: "session.header",
      order: 20,
      render: () => (
        <ctx.ui.Tooltip value={readSettings().tts.autoSpeak ? "Desligar leitura automática" : "Ligar leitura automática"} keys={ctx.keybinds.keybind(`${ctx.id}.toggle-autospeak`)}>
          <ctx.ui.IconButton
            icon="outline-audio"
            label={readSettings().tts.autoSpeak ? "Desligar leitura automática" : "Ligar leitura automática"}
            pressed={readSettings().tts.autoSpeak}
            disabled={!readSettings().enabled}
            variant="ghost-muted"
            size="small"
            onClick={() => void toggleAutoSpeak()}
          />
        </ctx.ui.Tooltip>
      ),
    })

    // Only shows while the in-composer button could not be injected.
    ctx.add(ComposerPill, {
      id: "dictate-fallback",
      show: () => {
        if (!readSettings().enabled || composerReady()) return undefined
        return {
          label: ctx.t("pill.dictate"),
          icon: "outline-wave-audio" as const,
          run: () => void toggleDictation(ctx),
        }
      },
    })

    ctx.add(SettingsPage, {
      id: "voice",
      title: ctx.t("settings.title"),
      icon: "outline-wave-audio",
      render: () => <VoiceSettingsPage />,
    })

    // Global Esc: cancel an ongoing recording, stop the player, or stop a
    // read-aloud. Dialogs and menus keep priority, so Escape there still
    // closes them first.
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      if (document.querySelector("dialog[open], [role='dialog']")) return
      if (dictationActive(ctx)) {
        event.preventDefault()
        discardDictation(ctx)
        return
      }
      if (playerActive() || readingQueue().active || readingQueue().waiting.length) {
        event.preventDefault()
        clearReadings()
        stop()
      }
    }
    document.addEventListener("keydown", onEscape)
    onCleanup(() => document.removeEventListener("keydown", onEscape))

    ctx.add(Style, css)
  },
})
