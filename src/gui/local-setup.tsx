import { createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { SetupStatus } from "../local-setup"
import { localSetupStatus } from "./client"

const SETUP_COMMAND = "npx --yes --package=https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/voice-setup-v3/tools/voice-setup-cli/cli.tgz voice-setup --confirm"

export function LocalSetup(props: { ctx: Context }) {
  const ui = props.ctx.ui
  const [status, setStatus] = createSignal<SetupStatus>()
  const [checking, setChecking] = createSignal(false)

  async function check() {
    setChecking(true)
    try { setStatus(await localSetupStatus(props.ctx)) }
    catch { props.ctx.toast.show({ title: "Não foi possível verificar os modelos locais.", variant: "error" }) }
    finally { setChecking(false) }
  }

  onMount(() => { void check() })

  return <ui.SettingsSection title="Instalação local de voz">
    <ui.SettingsRow title="Instalador recomendado" description={`No terminal, execute este comando para preparar e testar Libra e Whisper: ${SETUP_COMMAND}. A saída detalhada aparece no terminal; os downloads podem ser retomados se forem interrompidos.`} />
    <ui.SettingsRow title="Pré-requisitos" description="Mac Apple Silicon ou Ubuntu/Linux com NVIDIA; Python 3.11–3.13, Git e compiladores C/C++. No Ubuntu, o driver NVIDIA e o CUDA Toolkit (nvcc) devem estar instalados antes do setup. O instalador não usa sudo nem altera pacotes do sistema." />
    <ui.SettingsRow title="Estado dos componentes" description={status() ? `${status()!.supported ? "Plataforma suportada." : "Plataforma não suportada."} Libra: ${status()!.libraReady ? "arquivos presentes" : "não preparado"}. Whisper: ${status()!.whisperReady ? "arquivos presentes" : "não preparado"}.` : "Verificando instalação..."}>
      <ui.Button disabled={checking()} onClick={() => void check()}>{checking() ? "Verificando..." : "Atualizar estado"}</ui.Button>
    </ui.SettingsRow>
  </ui.SettingsSection>
}
