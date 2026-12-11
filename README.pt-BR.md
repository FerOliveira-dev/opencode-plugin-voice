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

O instalador guiado oferece suporte a **Mac com Apple Silicon** e **Ubuntu/Linux com NVIDIA**. No Ubuntu, o suporte CUDA é experimental.

Em ambos os sistemas, tenha:

- Python 3.11, 3.12 ou 3.13, com suporte a `venv`;
- Git e ferramentas de compilação C/C++;
- alguns GB livres para modelos, dependências e arquivos temporários.

No Mac, instale também as ferramentas de linha de comando do Xcode. No Ubuntu, antes de abrir o OpenCode, confirme que o driver NVIDIA funciona com `nvidia-smi`. O Whisper com CUDA também exige o CUDA Toolkit e `nvcc` disponível no `PATH`. O instalador não instala drivers, CUDA Toolkit, Homebrew ou pacotes do sistema, e não usa `sudo`.

### 3. Prepare os modelos

1. Abra **Settings → Voice**.
2. Em **Preparar modelos locais**, clique em **Verificar / atualizar progresso**.
3. Marque a autorização para downloads.
4. Clique em **Preparar Libra** e/ou **Preparar Whisper**. Aguarde a mensagem de conclusão e atualize o progresso.

O Libra instala um ambiente Python isolado e baixa cerca de 1 GB de pesos. O Whisper baixa o modelo `large-v3-turbo-q5_0` (cerca de 547 MiB) e compila o servidor local `whisper.cpp`. No Ubuntu, o ambiente do Libra instala PyTorch com CUDA e pode baixar vários GB adicionais. A preparação pode levar algum tempo; arquivos concluídos são reutilizados e downloads parciais podem ser retomados.

Os arquivos ficam em `~/.local/share/opencode/voice-models/`. Não copie o `.venv` de outro computador. Para usar leitura e ditado locais, prepare os dois componentes; se precisar de apenas um, prepare somente esse.

### Acesso à rede necessário

Na primeira preparação, o instalador obtém o código do Libra e do Whisper pelo GitHub, dependências pelo PyPI e os modelos e checksums da [release versionada no GitHub](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1). O download dos modelos e metadados não depende do Hugging Face. Os assets do GitHub redirecionam para `release-assets.githubusercontent.com`; é necessário testar o acesso a esse domínio na rede restrita. Não tente contornar controles de rede da organização; peça ao administrador para autorizar os domínios necessários.

### Ubuntu: observações importantes

- A instalação verifica o driver com `nvidia-smi`; o Whisper CUDA também precisa encontrar `nvcc`.
- O PyTorch CUDA instalado no ambiente Python não substitui o CUDA Toolkit necessário para compilar o Whisper.
- Mantenha os diretórios do CUDA Toolkit no `PATH` ao iniciar o OpenCode.
- A compilação e a inferência dependem da GPU e dos drivers locais; o suporte Linux/CUDA é experimental e ainda precisa de validação em hardware real.

Para detalhes de privacidade, funcionamento dos workers, testes e layout dos arquivos, consulte [FORK.md](FORK.md). Os runtimes e os pesos mantêm licenças próprias; veja também a seção de [licenciamento](FORK.md#licensing).
