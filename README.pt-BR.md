# OpenCode Voice — fork com Libra TTS

Fork modificado de [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice), com crédito ao autor original NakamuraIA e licença MIT preservada.

Libra TTS offline com streaming, oito vozes, estilos, normalização de fala em português, fila compartilhada, volume e atalho configurável para leitura automática. O ditado oferece Whisper local, OpenRouter, Groq e servidor de transcrição compatível com OpenAI.

**Libra é o único engine de Text-to-Speech. O pacote do plugin não embute pesos; eles são baixados separadamente da release versionada. Não há integrações internas de empresas, credenciais ou configurações pessoais.**

## Instalação

### 1. Instale o plugin

No terminal, execute:

```sh
opencode plugin add github:FerOliveira-dev/opencode-plugin-voice
```

Use o OpenCode Desktop 2.x. Instalar o plugin **não** baixa os modelos nem prepara os runtimes.

### 2. Confira os pré-requisitos

O instalador de terminal oferece suporte a **Mac com Apple Silicon** e **Ubuntu/Linux com NVIDIA**. No Ubuntu, o suporte CUDA é experimental.

Em ambos os sistemas, tenha:

- Node.js 20 ou superior, com `npm`/`npx` para executar o setup;
- Python 3.11, 3.12 ou 3.13, com suporte a `venv`;
- Git e ferramentas de compilação C/C++;
- alguns GB livres para modelos, dependências e arquivos temporários.

No Mac, instale também as ferramentas de linha de comando do Xcode. No Ubuntu, antes de abrir o OpenCode, confirme que o driver NVIDIA funciona com `nvidia-smi`. O Whisper com CUDA também exige o CUDA Toolkit e `nvcc` disponível no `PATH`. O instalador não instala drivers, CUDA Toolkit, Homebrew ou pacotes do sistema, e não usa `sudo`.

### 3. Prepare os modelos

Depois de adicionar o plugin, execute este comando explícito no terminal:

```sh
npx --yes --package=https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/voice-setup-v3/tools/voice-setup-cli/cli.tgz voice-setup --confirm
```

Ele verifica a plataforma, o Python e as ferramentas de compilação; depois prepara e valida **Libra e Whisper**. O terminal mostra o progresso detalhado. Você pode executar o comando novamente para reparar ou retomar uma instalação interrompida; arquivos íntegros são reutilizados. A tela **Settings → Voice** apenas informa se os arquivos necessários estão presentes.

O Libra instala um ambiente Python isolado e baixa cerca de 1 GB de pesos. O Whisper baixa o modelo `large-v3-turbo-q5_0` (cerca de 547 MiB) e compila o servidor local `whisper.cpp`. No Ubuntu, o ambiente do Libra instala PyTorch com CUDA e pode baixar vários GB adicionais. A preparação pode levar algum tempo; arquivos concluídos são reutilizados e downloads parciais podem ser retomados.

Os arquivos ficam em `~/.local/share/opencode/voice-models/`. Não copie o `.venv` de outro computador. O comando prepara os dois componentes juntos: Libra para leitura em voz alta e Whisper para ditado local.

### Acesso à rede necessário

O comando obtém o instalador pelo GitHub, pacotes Node pelo registro npm e dependências Python pelo PyPI e, no Ubuntu, pelo índice CUDA do PyTorch. Os modelos e checksums vêm da [release versionada no GitHub](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1). Nenhum desses downloads exige Hugging Face. Os assets do GitHub redirecionam para `release-assets.githubusercontent.com`; é necessário testar o acesso a esse domínio na rede restrita. Não tente contornar controles de rede da organização; peça ao administrador para autorizar os domínios necessários.

### Ubuntu: observações importantes

- A instalação verifica o driver com `nvidia-smi`; o Whisper CUDA também precisa encontrar `nvcc`.
- O PyTorch CUDA instalado no ambiente Python não substitui o CUDA Toolkit necessário para compilar o Whisper.
- Mantenha os diretórios do CUDA Toolkit no `PATH` ao iniciar o OpenCode.
- A compilação e a inferência dependem da GPU e dos drivers locais; o suporte Linux/CUDA é experimental e ainda precisa de validação em hardware real.

Para detalhes de privacidade, funcionamento dos workers, testes e layout dos arquivos, consulte [FORK.md](FORK.md). Os runtimes e os pesos mantêm licenças próprias; veja também a seção de [licenciamento](FORK.md#licensing).
