import { Show, createEffect, createSignal, onMount, onCleanup } from "solid-js"
import { usePlugin, type Context } from "@opencode/plugin/gui"
import { listModels as fetchModels, listVoices as fetchVoices, speak as speakRpc } from "./client"
import { fromBase64 } from "./recorder"
import { MicLevelTest } from "./mic-test"
import { LocalSetup } from "./local-setup"
import { loadSettings, readSettings, saveSettings } from "./settings-store"
import { LIBRA_VOICES, LIBRA_LANGUAGES, type SttProvider, type VoiceSettings, type TtsEngine, type LibraStyle } from "../settings"

interface ModelInfo {
  id: string
  name: string
  price?: string
}

interface VoiceInfo {
  shortName: string
  name: string
  gender: string
  locale: string
}

const providerOptions = [
  { value: "whisper", label: "Whisper local (gerenciado pelo plugin)" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "groq", label: "Groq" },
  { value: "local", label: "Local server" },
]

const languageOptions = [
  { value: "", label: "Auto-detect" },
  { value: "pt", label: "Português" },
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "it", label: "Italiano" },
  { value: "ja", label: "日本語" },
  { value: "nl", label: "Nederlands" },
  { value: "ru", label: "Русский" },
]

const temperatureOptions = [
  { value: "0", label: "0 (model default)" },
  { value: "0.2", label: "0.2" },
  { value: "0.5", label: "0.5" },
  { value: "1", label: "1" },
]

const engineOptions = [{ value: "libra", label: "Libra TTS (local, offline)" }]

const libraStyleOptions = [
  { value: "", label: "Natural (sem modo)" },
  { value: "cheerful", label: "Alegre" },
  { value: "documentary", label: "Documentário" },
  { value: "warm", label: "Acolhedora" },
  { value: "excited", label: "Animada" },
  { value: "calm", label: "Calma" },
  { value: "serious", label: "Séria" },
  { value: "tender", label: "Carinhosa" },
  { value: "dramatic", label: "Dramática" },
  { value: "wry", label: "Irônica" },
  { value: "sad", label: "Triste" },
  { value: "frightened", label: "Assustada" },
  { value: "whispering", label: "Sussurrada" },
]

export function VoiceSettingsPage() {
  const ctx = usePlugin()
  const ui = ctx.ui
  const [models, setModels] = createSignal<ModelInfo[]>([])
  const [voices, setVoices] = createSignal<VoiceInfo[]>([])
  const [loading, setLoading] = createSignal(false)
  const [playingSample, setPlayingSample] = createSignal(false)
  const [micLevel, setMicLevel] = createSignal(0)
  const [micActive, setMicActive] = createSignal(false)
  const [micError, setMicError] = createSignal("")

  const micTest = new MicLevelTest((level) => setMicLevel(level))

  onMount(() => {
    void loadSettings(ctx)
  })

  onCleanup(() => {
    micTest.stop()
  })

  async function toggleMicTest(): Promise<void> {
    if (micActive()) {
      micTest.stop()
      setMicActive(false)
      return
    }
    setMicError("")
    try {
      await micTest.start()
      setMicActive(true)
    } catch (error) {
      setMicError(error instanceof Error ? error.message : String(error))
    }
  }

  let refreshToken = 0
  async function refresh(): Promise<void> {
    const token = ++refreshToken
    setLoading(true)
    try {
      const [modelResult, voiceResult] = await Promise.all([
        fetchModels(ctx, readSettings().stt.provider),
        fetchVoices(ctx),
      ])
      if (token !== refreshToken) return
      setModels(modelResult.models)
      setVoices(voiceResult.voices)
    } catch {
      // empty lists; the selects still accept the saved values
    } finally {
      if (token === refreshToken) setLoading(false)
    }
  }

  let lastSelection: string | null = null
  createEffect(() => {
    const selection = `${readSettings().stt.provider}|${readSettings().tts.engine}`
    if (selection !== lastSelection) {
      lastSelection = selection
      void refresh()
    }
  })

  const s = () => readSettings().stt
  const t = () => readSettings().tts

  const patchStt = (patch: Partial<VoiceSettings["stt"]>) =>
    void saveSettings(ctx, { ...readSettings(), stt: { ...s(), ...patch } })
  const patchTts = (patch: Partial<VoiceSettings["tts"]>) =>
    void saveSettings(ctx, { ...readSettings(), tts: { ...t(), ...patch } })

  const modelValue = () => {
    const current = s()
    if (current.provider === "openrouter") return current.openrouterModel
    if (current.provider === "groq") return current.groqModel
    return current.localModel
  }

  const setModel = (value: string) => {
    const current = s()
    if (current.provider === "openrouter") patchStt({ openrouterModel: value })
    else if (current.provider === "groq") patchStt({ groqModel: value })
    else patchStt({ localModel: value })
  }

  const withCurrent = (list: { value: string; label: string }[], current: string) => {
    if (current && !list.some((option) => option.value === current)) {
      list.unshift({ value: current, label: current })
    }
    return list
  }

  const modelOptions = () =>
    withCurrent(
      models().map((model) => ({
        value: model.id,
        label: model.price ? `${model.id} · ${model.price}` : model.id,
      })),
      modelValue(),
    )

  const voiceOptions = () =>
    withCurrent(
      voices().map((voice) => ({
        value: voice.shortName,
        label: voice.shortName,
      })),
      t().voice,
    )

  async function playSample(): Promise<void> {
    if (playingSample()) return
    setPlayingSample(true)
    const sample = t().libraSampleText
    try {
      const result = await speakRpc(ctx, sample)
      const bytes = fromBase64(result.audioBase64)
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || "audio/mpeg" }))
      const audio = new Audio(url)
      audio.volume = t().volume / 100
      audio.addEventListener("ended", () => URL.revokeObjectURL(url), { once: true })
      await audio.play()
    } catch (error) {
      ctx.toast.show({
        title: `TTS error: ${error instanceof Error ? error.message : String(error)}`,
        variant: "error",
      })
    } finally {
      setPlayingSample(false)
    }
  }

  return (
    <ui.SettingsLayout title={ctx.t("settings.title")} description={ctx.t("settings.description")}>
      <ui.SettingsSection title="Plugin de voz">
        <ui.SettingsRow title="Ativar plugin de voz" description="Inicia os modelos locais selecionados com o OpenCode e os mantém em memória. Ao desativar, o ditado e a leitura são desligados e a memória é liberada.">
          <ui.Switch checked={readSettings().enabled} onChange={(enabled) => void saveSettings(ctx, { ...readSettings(), enabled })} label="Ativar plugin de voz" hideLabel />
        </ui.SettingsRow>
      </ui.SettingsSection>
      <LocalSetup ctx={ctx} />
      <ui.SettingsSection title="Speech to Text (dictation)">
        <ui.SettingsRow title="Provider" description="Where audio is transcribed.">
          <div class="nakamura-voice-control">
            <ui.Select
              options={providerOptions}
              value={s().provider}
              onChange={(value) => patchStt({ provider: value as SttProvider })}
              label="STT provider"
            />
          </div>
        </ui.SettingsRow>
        <Show when={s().provider === "whisper"} fallback={<ui.SettingsRow title="Model" description="Exact model id, or pick from the list.">
          <div class="nakamura-voice-stack">
            <ui.TextInput value={modelValue()} onInput={setModel} label="STT model" />
            <ui.Select
              options={modelOptions()}
              value={modelValue()}
              onChange={setModel}
              label="Model list"
              disabled={loading()}
            />
          </div>
        </ui.SettingsRow>}>
          <ui.SettingsRow title="Whisper Large V3 Turbo Q5" description="O plugin carrega o modelo ao iniciar e o mantém em memória entre transcrições." />
        </Show>
        <ui.SettingsRow title="Language" description="ISO 639-1 code, or auto-detect.">
          <div class="nakamura-voice-control">
            <ui.Select
              options={languageOptions}
              value={s().language}
              onChange={(value) => patchStt({ language: value })}
              label="Language"
            />
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow title="Prompt" description="Optional vocabulary/context hint for transcription; it is not a reliable punctuation or formatting instruction.">
          <ui.TextInput
            value={s().prompt}
            onInput={(value) => patchStt({ prompt: value })}
            label="Prompt"
            placeholder="e.g. technical terms: SolidJS, opencode"
          />
        </ui.SettingsRow>
        <ui.SettingsRow title="Temperature" description="Lower is more deterministic.">
          <div class="nakamura-voice-control">
            <ui.Select
              options={temperatureOptions}
              value={String(s().temperature)}
              onChange={(value) => patchStt({ temperature: Number(value) })}
              label="Temperature"
            />
          </div>
        </ui.SettingsRow>
        <Show when={s().provider === "local"}>
          <ui.SettingsRow
            title="Local server URL"
            description="OpenAI-compatible endpoint, e.g. http://localhost:8000 (faster-whisper-server, whisper.cpp)."
          >
            <ui.TextInput
              value={s().localBaseUrl}
              onInput={(value) => patchStt({ localBaseUrl: value })}
              label="Local base URL"
            />
          </ui.SettingsRow>
          <ui.SettingsRow title="Local API key" description="Optional for local servers.">
            <ui.TextInput
              type="password"
              value={s().localApiKey}
              onInput={(value) => patchStt({ localApiKey: value })}
              label="Local API key"
              placeholder="Optional"
            />
          </ui.SettingsRow>
        </Show>
        <ui.SettingsRow title="OpenRouter API key" description={s().hasOpenrouterKey ? "Saved. Type a new key to replace it, or clear the field to remove." : "Saved in this plugin only. Or set OPENROUTER_API_KEY in the environment."}>
          <div class="nakamura-voice-row">
            <ui.TextInput
              type="password"
              value={s().openrouterApiKey}
              onInput={(value) => patchStt({ openrouterApiKey: value })}
              label="OpenRouter API key"
              placeholder="sk-or-v1-…"
            />
            <Show when={s().hasOpenrouterKey}>
              <ui.Button onClick={() => patchStt({ openrouterApiKey: "" })}>Remove</ui.Button>
            </Show>
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow title="Groq API key" description={s().hasGroqKey ? "Saved. Type a new key to replace it, or clear the field to remove." : "Saved in this plugin only. Or set GROQ_API_KEY in the environment."}>
          <div class="nakamura-voice-row">
            <ui.TextInput
              type="password"
              value={s().groqApiKey}
              onInput={(value) => patchStt({ groqApiKey: value })}
              label="Groq API key"
              placeholder="gsk_…"
            />
            <Show when={s().hasGroqKey}>
              <ui.Button onClick={() => patchStt({ groqApiKey: "" })}>Remove</ui.Button>
            </Show>
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow title="Microphone" description="Check the input level before dictating.">
          <div class="nakamura-voice-row">
            <div class="nakamura-voice-meter" aria-hidden="true">
              <div class="nakamura-voice-meter-fill" style={{ width: `${Math.min(100, Math.round(micLevel() * 400))}%` }} />
            </div>
            <ui.Button onClick={() => void toggleMicTest()}>
              {micActive() ? "Stop test" : "Test microphone"}
            </ui.Button>
          </div>
        </ui.SettingsRow>
        <Show when={micError() !== ""}>
          <ui.SettingsRow title="" description={micError()}>
          </ui.SettingsRow>
        </Show>
      </ui.SettingsSection>

      <ui.SettingsSection title="Text to Speech">
        <ui.SettingsRow
          title="Engine"
          description="Selecione Kokoro para escolher uma voz local em português brasileiro na lista abaixo."
        >
          <ui.Select
            options={engineOptions}
            value={false ? "kokoro" : t().engine}
            onChange={() => {}}
            label="TTS engine"
          />
        </ui.SettingsRow>
        <Show when={t().engine === "libra"}>
          <ui.SettingsRow title="Voz" description="Oito presets do Libra. Um único modelo residente, com síntese offline e streaming.">
            <ui.Select options={LIBRA_VOICES.map((voice) => ({ value: voice, label: voice[0].toUpperCase() + voice.slice(1) }))} value={t().voice} onChange={(value) => patchTts({ voice: value })} label="Voz Libra TTS" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Modo da voz" description="Estilo próprio do Libra, sem filtros no áudio. Alegre mantém o ajuste aprovado para a Nina.">
            <ui.Select options={libraStyleOptions} value={t().libraStyle} onChange={(value) => patchTts({ libraStyle: value as LibraStyle, ...(value ? {} : { libraPace: "" }) })} label="Modo Libra TTS" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Idioma" description="Português mantém a normalização PT-BR. Auto usa a detecção do Libra; texto latino é tratado como inglês.">
            <ui.Select options={LIBRA_LANGUAGES.map((value) => ({ value, label: value === "pt" ? "Português (pt)" : value === "auto" ? "Automático" : value }))} value={t().libraLanguage} onChange={(value) => patchTts({ libraLanguage: value })} label="Idioma Libra" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Ritmo do Libra" description="Slow ou fast exigem um estilo. Não é alteração de velocidade do player.">
            <ui.Select options={[{ value: "", label: "Original" }, { value: "slow", label: "Lento (slow)" }, { value: "fast", label: "Rápido (fast)" }]} value={t().libraPace} onChange={(value) => patchTts({ libraPace: value as "" | "slow" | "fast" })} disabled={!t().libraStyle} label="Ritmo Libra" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Seed" description="Inteiro de 0 a 2147483647. Mesma seed, texto e parâmetros reproduzem a geração.">
            <ui.TextInput value={String(t().libraSeed)} onInput={(value) => { if (/^\d+$/.test(value) && Number(value) <= 2147483647) patchTts({ libraSeed: Number(value) }) }} label="Seed Libra" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Temperatura" description="De 0,05 a 2,0. Padrão do modelo: 0,5.">
            <ui.Select options={withCurrent(Array.from({ length: 40 }, (_, index) => { const value = String((index + 1) / 20); return { value, label: value } }), String(t().libraTemperature))} value={String(t().libraTemperature)} onChange={(value) => patchTts({ libraTemperature: Number(value) })} label="Temperatura Libra" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Intervalo entre frases" description="Silêncio em segundos entre enunciados, de 0 a 10. Padrão: 0,3.">
            <ui.Select options={withCurrent(Array.from({ length: 101 }, (_, index) => { const value = String(index / 10); return { value, label: `${value} s` } }), String(t().libraGap))} value={String(t().libraGap)} onChange={(value) => patchTts({ libraGap: Number(value) })} label="Gap Libra" />
          </ui.SettingsRow>
          <ui.SettingsRow title="Texto para testar" description="Até 2000 caracteres neste campo. A leitura automática continua usando o texto da resposta completa.">
            <ui.TextInput value={t().libraSampleText} onInput={(value) => patchTts({ libraSampleText: value.slice(0, 2000) })} label="Texto de teste Libra" />
          </ui.SettingsRow>
        </Show>
        <ui.SettingsRow title="Volume" description="Somente o plugin: 0% silencia e 100% mantém o áudio original, sem amplificação. Não altera o volume do computador.">
          <ui.Select options={withCurrent(Array.from({ length: 21 }, (_, index) => ({ value: String(index * 5), label: `${index * 5}%` })), String(t().volume))} value={String(t().volume)} onChange={(value) => patchTts({ volume: Number(value) })} label="Volume do plugin" />
        </ui.SettingsRow>
        <ui.SettingsRow title="Auto read-aloud" description="Lê mensagens intermediárias e finais das abas abertas, em uma fila única. Trocar de aba não interrompe a leitura.">
          <ui.Switch checked={t().autoSpeak} onChange={(value) => patchTts({ autoSpeak: value })} label="Auto read-aloud" hideLabel />
        </ui.SettingsRow>
        <ui.SettingsRow title="Atalho da leitura automática" description="Ctrl é a tecla Control. Mod é Command no Mac e Ctrl no Windows/Linux. Uma personalização em Settings → Shortcuts tem prioridade sobre esta escolha.">
          <ui.Select options={withCurrent([
            { value: "ctrl+shift+a", label: "Ctrl + Shift + A (padrão)" },
            { value: "ctrl+shift+v", label: "Ctrl + Shift + V" },
            { value: "mod+alt+a", label: "Command/Ctrl + Alt + A" },
            { value: "none", label: "Sem atalho" },
          ], t().autoSpeakShortcut)} value={t().autoSpeakShortcut} onChange={(value) => patchTts({ autoSpeakShortcut: value })} label="Atalho da leitura automática" />
        </ui.SettingsRow>
        <ui.SettingsRow title="Test" description="Listen to a short sample in the current voice.">
          <ui.Button onClick={() => void playSample()} busy={playingSample()}>
            Play sample
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}
