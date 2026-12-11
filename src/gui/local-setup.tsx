import { createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { SetupStatus, SetupComponent } from "../local-setup"
import { localSetupStatus, localSetupStart } from "./client"

export function LocalSetup(props: { ctx: Context }) {
  const ui = props.ctx.ui
  const [status, setStatus] = createSignal<SetupStatus>()
  const [confirmed, setConfirmed] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  async function check() {
    try { setStatus(await localSetupStatus(props.ctx)) }
    catch { props.ctx.toast.show({ title: "Não foi possível consultar a preparação.", variant: "error" }) }
  }
  async function install(component: SetupComponent) {
    if (!confirmed() || busy()) return
    setBusy(true)
    try { setStatus(await localSetupStart(props.ctx, component)) }
    catch (error) { props.ctx.toast.show({ title: error instanceof Error ? error.message : "Falha ao iniciar preparação.", variant: "error" }) }
    finally { setBusy(false) }
  }
  return <ui.SettingsSection title="Preparar modelos locais">
    <ui.SettingsRow title="Verificar instalação" description="Mac Apple Silicon, Python 3.11+ e ferramentas Apple de compilação. O servidor Whisper é compilado em um diretório próprio. Nenhum download automático ao instalar o plugin.">
      <ui.Button onClick={() => void check()}>Verificar / atualizar progresso</ui.Button>
    </ui.SettingsRow>
    <ui.SettingsRow title="Estado" description={status() ? `${status()!.message} Libra: ${status()!.libraReady ? "arquivos disponíveis" : "faltam arquivos"}. Whisper: ${status()!.whisperReady ? "arquivos disponíveis" : "faltam arquivos"}.` : "Clique em verificar antes de instalar."} />
    <ui.SettingsRow title="Autorizar preparação" description="Libra baixa cerca de 1 GB de pesos, além das dependências Python. Whisper baixa seu modelo Q5; o tamanho exato é informado pelos metadados oficiais. Os arquivos ficam em ~/.local/share/opencode/voice-models. Requer internet e espaço adicional para cache. Não usa sudo nem instala Homebrew.">
      <ui.Switch checked={confirmed()} onChange={setConfirmed} label="Autorizo os downloads e a preparação dos componentes escolhidos" />
    </ui.SettingsRow>
    <ui.SettingsRow title="Instalar / retomar" description="Reutiliza arquivos concluídos e preserva downloads parciais. Não muda sua voz, estilo ou provedor. Use atualizar progresso para acompanhar.">
      <ui.Button disabled={!confirmed() || !status()?.supported || status()?.running || busy()} onClick={() => void install("libra")}>Preparar Libra</ui.Button>
      <ui.Button disabled={!confirmed() || !status()?.supported || status()?.running || busy()} onClick={() => void install("whisper")}>Preparar Whisper</ui.Button>
    </ui.SettingsRow>
  </ui.SettingsSection>
}
