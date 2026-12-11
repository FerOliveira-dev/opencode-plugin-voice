# OpenCode Voice — fork com Libra TTS

Fork modificado de [NakamuraIA/opencode-plugin-voice](https://github.com/NakamuraIA/opencode-plugin-voice), com crédito ao autor original NakamuraIA e licença MIT preservada.

Libra TTS offline com streaming, oito vozes, estilos, normalização de fala em português, fila compartilhada, volume e atalho configurável para leitura automática. O ditado oferece Whisper local, OpenRouter, Groq e servidor de transcrição compatível com OpenAI.

**Libra é o único engine de Text-to-Speech. O pacote do plugin não embute pesos; eles são baixados separadamente da release versionada. Não há integrações internas de empresas, credenciais ou configurações pessoais.**

## Instalação

### Instale e prepare tudo

No terminal, execute este único comando:

```sh
curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh
```

O comando pede ao OpenCode para instalar o plugin, localiza os arquivos do projeto baixados pelo próprio OpenCode e executa o setup dentro dessa pasta. Ele instala e valida Node.js 22 e Python 3.12 localmente, sem `sudo`, e prepara **Libra e Whisper**. Não é necessário clonar o projeto nem instalar Node.js ou Python antes. Use o OpenCode Desktop 2.x.

O setup oferece suporte a **Mac com Apple Silicon** e **Ubuntu/Linux com NVIDIA**. No Ubuntu, o suporte CUDA é experimental. Requer `curl`, `tar`, uma ferramenta SHA-256, Git e ferramentas de compilação C/C++. No Mac, instale as ferramentas de linha de comando do Xcode. No Ubuntu, o driver NVIDIA precisa funcionar (`nvidia-smi`), e o Whisper com CUDA exige o CUDA Toolkit com `nvcc` no `PATH`. O setup não instala drivers, Homebrew, pacotes do sistema ou compiladores, e não usa `sudo`.

Para instalar apenas os runtimes locais, sem baixar modelos:

```sh
curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh -s -- --bootstrap-only
```

Você pode repetir o comando completo para retomar a instalação; ele pede ao OpenCode para atualizar o plugin antes de executar o instalador, reutilizando os modelos já verificados. Se a atualização falhar, o setup para em vez de executar uma cópia antiga do cache. A tela **Settings → Voice** apenas informa se os arquivos necessários estão presentes.

O Libra instala um ambiente Python isolado e baixa cerca de 1 GB de pesos. O Whisper baixa o modelo `large-v3-turbo-q5_0` (cerca de 547 MiB) e compila o servidor local `whisper.cpp`. No Ubuntu, o ambiente do Libra instala PyTorch com CUDA e pode baixar vários GB adicionais. A preparação pode levar algum tempo; arquivos concluídos são reutilizados e downloads parciais podem ser retomados.

Os arquivos ficam em `~/.local/share/opencode/voice-models/`. Não copie o `.venv` de outro computador. O comando prepara os dois componentes juntos: Libra para leitura em voz alta e Whisper para ditado local.

### Acesso à rede necessário

O script inicial vem de `raw.githubusercontent.com`; o OpenCode obtém o plugin do GitHub e suas dependências JavaScript do registro npm. O setup baixa Node.js da distribuição oficial, uv e Python gerenciado pelo uv, além das dependências Python do PyPI e, no Ubuntu, do índice CUDA do PyTorch. Os modelos e seus checksums vêm da [release versionada no GitHub](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1). Nenhum download de modelo ou checksum usa Hugging Face. Os assets do GitHub redirecionam para `release-assets.githubusercontent.com`; é necessário testar o acesso a esse domínio na rede restrita. Não tente contornar controles de rede da organização; peça ao administrador para autorizar os domínios necessários.

### Ubuntu: observações importantes

- A instalação verifica o driver com `nvidia-smi`; o Whisper CUDA também precisa encontrar `nvcc`.
- A pré-checagem do Whisper exige um Toolkit completo: compilador executável, headers e `libcudart.so`. O setup procura o Toolkit do `nvcc` no `PATH` e os locais convencionais `/usr/local/cuda` e `/opt/cuda`. Para instalações em outro local, exporte `CUDAToolkit_ROOT` com a raiz do Toolkit antes de executar o comando; `CUDA_HOME` e `CUDA_PATH` também são aceitos. Uma raiz explicitamente configurada, mas incompleta, gera erro em vez de selecionar outra silenciosamente.
- O PyTorch CUDA instalado no ambiente Python não substitui o CUDA Toolkit necessário para compilar o Whisper.
- Mantenha os diretórios do CUDA Toolkit no `PATH` ao iniciar o OpenCode.
- A compilação e a inferência dependem da GPU e dos drivers locais; o suporte Linux/CUDA é experimental e ainda precisa de validação em hardware real.

Para detalhes de privacidade, funcionamento dos workers, testes e layout dos arquivos, consulte [FORK.md](FORK.md). Os runtimes e os pesos mantêm licenças próprias; veja também a seção de [licenciamento](FORK.md#licensing).
