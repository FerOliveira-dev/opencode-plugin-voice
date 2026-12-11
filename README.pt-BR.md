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

O setup oferece suporte a **Mac com Apple Silicon** e **Ubuntu/Linux x64 com NVIDIA**. Requer `curl`, `tar`, uma ferramenta SHA-256 e Git. O Whisper usa um runtime pronto: não exige CMake, compilação C/C++ ou CUDA Toolkit. No Linux, continuam necessários o driver NVIDIA compatível (`nvidia-smi`) e as bibliotecas de execução C/C++ e OpenMP do sistema. O setup não instala drivers, Homebrew ou pacotes do sistema, e não usa `sudo`. Linux ARM64 não possui pacote pré-compilado suportado e gera erro explícito, sem compilar nem trocar para CPU silenciosamente. O pacote Mac é selecionado do upstream, mas ainda precisa de teste completo em hardware Mac.

Para instalar apenas os runtimes locais, sem baixar modelos:

```sh
curl -fsSL https://raw.githubusercontent.com/FerOliveira-dev/opencode-plugin-voice/main/setup.sh | sh -s -- --bootstrap-only
```

Você pode repetir o comando completo para retomar a instalação; ele pede ao OpenCode para atualizar o plugin antes de executar o instalador, reutilizando os modelos já verificados. Se a atualização falhar, o setup para em vez de executar uma cópia antiga do cache. A tela **Settings → Voice** apenas informa se os arquivos necessários estão presentes.

O Libra instala um ambiente Python isolado e baixa cerca de 1 GB de pesos. O Whisper baixa o modelo `large-v3-turbo-q5_0` (cerca de 547 MiB) e o runtime fixado do [OpenWhispr 0.0.12](https://github.com/OpenWhispr/whisper.cpp/releases/tag/0.0.12). O pacote Linux CUDA tem cerca de 800 MB e inclui suas bibliotecas CUDA; o pacote Mac Metal tem cerca de 1,3 MB. O SHA-256 é verificado antes da extração, e o setup testa o carregamento do modelo e uma inferência offline antes de ativar o runtime. Servidores antigos são preservados. No Ubuntu, o Libra também instala PyTorch com CUDA e pode baixar vários GB adicionais. Os downloads mostram porcentagem, tamanho transferido e velocidade; arquivos verificados são reutilizados e downloads parciais podem ser retomados.

Os arquivos ficam em `~/.local/share/opencode/voice-models/`. Não copie o `.venv` de outro computador. O comando prepara os dois componentes juntos: Libra para leitura em voz alta e Whisper para ditado local.

### Acesso à rede necessário

O script inicial vem de `raw.githubusercontent.com`; o OpenCode obtém o plugin do GitHub e suas dependências JavaScript do registro npm. O setup baixa Node.js da distribuição oficial, uv e Python gerenciado pelo uv, além das dependências Python do PyPI e, no Ubuntu, do índice CUDA do PyTorch. Os modelos e seus checksums vêm da [release versionada no GitHub](https://github.com/FerOliveira-dev/opencode-plugin-voice/releases/tag/voice-models-v1). Nenhum download de modelo ou checksum usa Hugging Face. Os assets do GitHub redirecionam para `release-assets.githubusercontent.com`; é necessário testar o acesso a esse domínio na rede restrita. Não tente contornar controles de rede da organização; peça ao administrador para autorizar os domínios necessários.

### Ubuntu: observações importantes

- A instalação verifica o driver com `nvidia-smi`; não exige `nvcc` ou CUDA Toolkit.
- O pacote pronto inclui bibliotecas CUDA, não o driver NVIDIA. O teste offline deve confirmar uso de CUDA; GPU ou driver incompatíveis geram erro, sem fallback para CPU.
- A instalação e a transcrição Linux x64 CUDA foram testadas em uma RTX 4070; isso não garante compatibilidade com toda distribuição ou GPU.
- O servidor pronto usa uma porta TCP dinâmica em `127.0.0.1`, prefixo aleatório nas rotas e uma pasta privada vazia para arquivos estáticos. Não fica exposto à rede local, mas isso não é autenticação contra outros processos/usuários da máquina. Servidores antigos continuam usando socket Unix.

Para detalhes de privacidade, funcionamento dos workers, testes e layout dos arquivos, consulte [FORK.md](FORK.md). Os runtimes e os pesos mantêm licenças próprias; veja também a seção de [licenciamento](FORK.md#licensing).
