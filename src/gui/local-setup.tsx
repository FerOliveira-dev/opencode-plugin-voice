import { createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { SetupStatus } from "../local-setup"
import { localSetupStatus } from "./client"

const SETUP_COMMAND = "curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh"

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
    <ui.SettingsRow title="Instalador recomendado" description={`Execute no terminal: ${SETUP_COMMAND}. O comando instala o plugin no OpenCode e prepara Node.js, Python, Libra e Whisper usando os arquivos do pacote baixado pelo próprio OpenCode. Os downloads podem ser retomados se forem interrompidos.`} />
    <ui.SettingsRow title="Pré-requisitos" description="Mac Apple Silicon ou Ubuntu/Linux x64 com NVIDIA; shell, curl, tar e Git. Node.js e Python são preparados pelo setup. O Whisper usa runtime pré-compilado, sem CMake ou CUDA Toolkit; no Linux exige driver NVIDIA compatível e bibliotecas de execução do sistema. Não há pacote Linux ARM64. O setup não usa sudo nem altera pacotes do sistema." />
    <ui.SettingsRow title="Estado dos componentes" description={status() ? `${status()!.supported ? "Plataforma suportada." : "Plataforma não suportada."} Libra: ${status()!.libraReady ? "arquivos presentes" : "não preparado"}. Whisper: ${status()!.whisperReady ? "arquivos presentes" : "não preparado"}.` : "Verificando instalação..."}>
      <ui.Button disabled={checking()} onClick={() => void check()}>{checking() ? "Verificando..." : "Atualizar estado"}</ui.Button>
    </ui.SettingsRow>
  </ui.SettingsSection>
}
