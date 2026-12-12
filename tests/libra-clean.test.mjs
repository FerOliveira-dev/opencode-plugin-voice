import assert from "node:assert/strict"
import { test } from "node:test"
import { build } from "esbuild"

const bundled = await build({ entryPoints: ["src/tts.ts"], bundle: true, platform: "node", format: "esm", write: false })
const { cleanForSpeech, normalizeForSpeech, stripMarkdown, splitForSpeech } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
)

test("tables are layout, never speech, with or without outer pipes", () => {
  const piped = "Resumo:\n\n| Arquivo | Status |\n|---|---|\n| src/a.ts | ok |\n| src/b.ts | falhou |\n\nFim."
  const bare = "Resumo:\n\nArquivo | Status\n--- | ---\na.ts | ok\nb.ts | falhou\n\nFim."
  for (const input of [piped, bare]) {
    assert.equal(cleanForSpeech(input), "Resumo.\n\nFim.")
    assert.deepEqual(splitForSpeech(input), ["Resumo.", "Fim."])
  }
})

test("fenced code blocks are layout, never speech", () => {
  assert.equal(cleanForSpeech("Antes.\n\n```js\nconsole.log(1)\n```\n\nDepois."), "Antes.\n\nDepois.")
  assert.deepEqual(splitForSpeech("Antes.\n\n```js\nconsole.log(1)\n```\n\nDepois."), ["Antes.", "Depois."])
})

test("Markdown structure becomes Portuguese prose, not English labels", () => {
  assert.equal(stripMarkdown("## Título\n\n**Negrito** e *itálico*."), "Título\n\nNegrito e itálico.")
  assert.equal(cleanForSpeech("## Título\n\n**Negrito** e *itálico*."), "Título.\n\nNegrito e itálico.")
  assert.equal(cleanForSpeech("Veja [docs](https://example.com)."), "Veja docs.")
  assert.equal(cleanForSpeech("1. Build\n2. Test"), "bíld.\n\nTest")
  for (const output of [
    cleanForSpeech("## Título\n\n**Negrito** e *itálico*."),
    cleanForSpeech("1. Build\n2. Test"),
    cleanForSpeech("![diagrama](img.png) e texto."),
  ]) {
    assert.doesNotMatch(output, /\b(?:One|Two|Image|divided by|code block)\b/)
  }
})

test("tts-normalize writes dates, money and numbers in pt-BR", () => {
  assert.equal(
    cleanForSpeech("Em 10/12/2026: R$ 1.234,56."),
    "Em dez de dezembro de dois mil e vinte e seis: mil duzentos e trinta e quatro reais e cinquenta e seis centavos.",
  )
  assert.equal(
    cleanForSpeech("Paguei R$ 15,50 às 10h30. Deploy em 3 minutos."),
    "Paguei quinze reais e cinquenta centavos às dez horas e trinta. diplói em três minutos.",
  )
  assert.equal(cleanForSpeech("O valor é 100% e o ID é 42."), "O valor é cem por cento e o i dê é quarenta e dois.")
})

test("paths are spoken as words, English terms keep their hint", () => {
  assert.equal(
    cleanForSpeech("Arquivos `src/tts.ts`, `src/pocket.ts` e `src/voice.ts` revisados."),
    "Arquivos tts, pocket e voice revisados.",
  )
  assert.equal(cleanForSpeech("Salvei em ~/Downloads/sample.wav. Pode ouvir."), "Salvei em sample. Pode ouvir.")
  assert.equal(cleanForSpeech("Está na branch fix/manual-sync, sem deploy."), "Está na bréntch fix manual sínc, sem diplói.")
  assert.equal(cleanForSpeech("O arquivo tests/speech-rules.test.mjs foi alterado."), "O arquivo speech rules test foi alterado.")
  assert.equal(cleanForSpeech("Veja [docs](https://example.com/docs) e pronto."), "Veja docs e pronto.")
  assert.equal(cleanForSpeech("Use src/components na explicação."), "Use sórs components na explicação.")
  assert.equal(cleanForSpeech("a<=2 e a>=1. a!=b."), "a menor ou igual a 2 e a maior ou igual a 1. a diferente de b.")
  assert.equal(cleanForSpeech("Ok ✅ feito 🚀 agá_emoji."), "Ok ✅ feito 🚀 agá_emoji.")
})

test("splitForSpeech keeps paragraphs separate and drops table/code", () => {
  assert.deepEqual(
    splitForSpeech("Primeiro parágrafo com uma frase.\n\nSegundo parágrafo com outra frase."),
    ["Primeiro parágrafo com uma frase.", "Segundo parágrafo com outra frase."],
  )
})

test("line breaks become full stops without duplicating punctuation", () => {
  assert.equal(cleanForSpeech("Primeira linha\nsegunda linha."), "Primeira linha.\nsegunda linha.")
  assert.equal(cleanForSpeech("Primeira frase.\nSegunda frase."), "Primeira frase.\nSegunda frase.")
  assert.equal(cleanForSpeech("Primeira linha,\nsegunda linha."), "Primeira linha.\nsegunda linha.")
  assert.equal(cleanForSpeech("Primeira linha;\nsegunda linha."), "Primeira linha.\nsegunda linha.")
  assert.equal(cleanForSpeech("Resumo:\nFim."), "Resumo.\nFim.")
  assert.equal(cleanForSpeech("Primeira linha\n\nsegunda linha."), "Primeira linha.\n\nsegunda linha.")
  assert.deepEqual(splitForSpeech("Primeira linha\nsegunda linha."), ["Primeira linha.", "segunda linha."])
})

test("hexadecimal hashes in inline code are spelled before number normalization", () => {
  assert.equal(
    cleanForSpeech("Integrado e publicado, no commit `9a29792`."),
    "Integrado e publicado, no co mit nove, a, dois, nove, sete, nove, dois.",
  )
  assert.equal(cleanForSpeech("Publicado: `9A29792`."), "Publicado: nove, a, dois, nove, sete, nove, dois.")
  assert.equal(cleanForSpeech("`1234567`"), "um, dois, três, quatro, cinco, seis, sete")
  assert.equal(cleanForSpeech("`abcdefa`"), "a, bê, cê, dê, ê, éfe, a")
  assert.equal(cleanForSpeech("``9a29792``"), "nove, a, dois, nove, sete, nove, dois")
  for (const length of [40, 64]) {
    const hash = "0".repeat(length)
    assert.equal(cleanForSpeech(`\`${hash}\``), Array(length).fill("zero").join(", "))
  }
  assert.deepEqual(splitForSpeech("Publicado: `9a29792`."), ["Publicado: nove, a, dois, nove, sete, nove, dois."])
})

test("hash spelling leaves plain text, other inline code and Markdown stripping unchanged", () => {
  assert.equal(stripMarkdown("Publicado: `9a29792`."), "Publicado: 9a29792.")
  for (const text of ["9a29792", "1234567", "abcdefa"]) {
    assert.equal(cleanForSpeech(text), normalizeForSpeech(text))
  }
  for (const text of ["abc123", "g123456", "9a29792 extra", "a".repeat(65)]) {
    assert.equal(cleanForSpeech(`\`${text}\``), cleanForSpeech(text))
  }
  assert.equal(cleanForSpeech("'9a29792'"), cleanForSpeech(stripMarkdown("'9a29792'")))
  assert.equal(cleanForSpeech("\\`9a29792\\`"), "`9a29792`")
  assert.equal(cleanForSpeech("`9a29792`", "en-US"), cleanForSpeech("9a29792", "en-US"))
  assert.equal(cleanForSpeech("**Publicado: `9a29792`.**"), "Publicado: nove, a, dois, nove, sete, nove, dois.")
})

test("technical terms use their curated spoken forms after normalization", () => {
  assert.equal(cleanForSpeech("Node e Node.js."), "Nôde e Nôde.")
  assert.equal(cleanForSpeech("GitHub"), "guitirrâbe")
  assert.equal(cleanForSpeech("git e Git."), "guiti e guiti.")
  assert.equal(cleanForSpeech("Git e GitHub."), "guiti e guitirrâbe.")
  assert.equal(cleanForSpeech("Hugging Face"), "Râguim Feice")
  assert.equal(cleanForSpeech("Python"), "páitom")
  assert.equal(cleanForSpeech("PyTorch"), "paitórti")
  assert.equal(cleanForSpeech("model"), "mó dêl")
  assert.equal(cleanForSpeech("venv, whisper.cpp ou llama.cpp."), "venvi, whisper cê pê pê ou llama cê pê pê.")
  assert.equal(cleanForSpeech("arquivo.cpp"), "arquivo cê pê pê")
  assert.equal(cleanForSpeech("cpp e C++."), "cê pê pê e cê mais mais.")
  assert.equal(cleanForSpeech("tokenizer"), "toquenáizer")
  assert.equal(cleanForSpeech("toolkit"), "tôlquite")
  assert.equal(cleanForSpeech("typecheck e Typecheck."), "táipe tchék e táipe tchék.")
  assert.equal(cleanForSpeech("setup e Setup."), "sé tâp e sé tâp.")
  assert.equal(cleanForSpeech("commit e Commit."), "co mit e co mit.")
  assert.equal(cleanForSpeech("SHA e sha."), "chá e chá.")
  assert.equal(cleanForSpeech("SHA-256"), "chá duzentos e cinquenta e seis")
  assert.equal(cleanForSpeech("`SHA-256`"), "chá duzentos e cinquenta e seis")
  assert.equal(cleanForSpeech("sha-512"), "chá quinhentos e doze")
  assert.equal(
    cleanForSpeech("Node.js com .venv, PyTorch, model, codec, tokenizer e CMake + C++ compiler."),
    "Nôde com venvi, paitórti, mó dêl, códec, toquenáizer e cê mêique mais cê mais mais compiler.",
  )
  assert.equal(cleanForSpeech("PyTorch/MLX."), "paitórti ême éle chiz.")
})

test("published setup reply expands the SHA number without changing existing pronunciations", () => {
  const text = "**Integrado e publicado**, no commit `9a29792`.\n\nAgora o setup baixa o Whisper pronto, verifica o SHA-256 e testa a GPU antes de ativá-lo. **Não compila nem exige CUDA Toolkit.** Também mostra porcentagem, tamanho e velocidade dos downloads."
  assert.equal(
    cleanForSpeech(text),
    "Integrado e publicado, no co mit nove, a, dois, nove, sete, nove, dois.\n\nAgora o sé tâp baixa o Whisper pronto, verifica o chá duzentos e cinquenta e seis e testa a gêpêu antes de ativá-lo. Não compila nem exige CUDA tôlquite. Também mostra porcentagem, tamanho e velocidade dos downloads.",
  )
  const chunks = splitForSpeech(text)
  for (const chunk of chunks) assert.equal(cleanForSpeech(chunk), chunk)
})

test("processor architectures spell initials, preserve word parts and write numbers in full", () => {
  const cases = [
    ["x86", "chiz oitenta e seis"],
    ["x86_64", "chiz oitenta e seis, sessenta e quatro"],
    ["x86-32", "chiz oitenta e seis, trinta e dois"],
    ["x64", "chiz sessenta e quatro"],
    ["AMD64", "a ême dê sessenta e quatro"],
    ["i386", "i trezentos e oitenta e seis"],
    ["i686", "i seiscentos e oitenta e seis"],
    ["IA-64", "i a sessenta e quatro"],
    ["ARM", "a érre ême"],
    ["ARM32", "a érre ême trinta e dois"],
    ["ARM64", "a érre ême sessenta e quatro"],
    ["AArch64", "a Arch sessenta e quatro"],
    ["AArch32", "a Arch trinta e dois"],
    ["ARMv7l", "a érre ême vê sete éle"],
    ["ARMv7", "a érre ême vê sete"],
    ["ARMv8", "a érre ême vê oito"],
    ["ARMv8.1", "a érre ême vê oito ponto um"],
    ["armhf", "a érre ême agá éfe"],
    ["RISC-V", "rísqui vê"],
    ["RISC", "rísqui"],
    ["riscv64", "rísqui vê sessenta e quatro"],
    ["MIPS", "ême i pê ésse"],
    ["mips64el", "ême i pê ésse sessenta e quatro ê éle"],
    ["PowerPC", "Power pê cê"],
    ["PowerPC64LE", "Power pê cê sessenta e quatro éle ê"],
    ["PPC64LE", "pê pê cê sessenta e quatro éle ê"],
    ["SPARC", "ésse pê a érre cê"],
    ["sparc64", "ésse pê a érre cê sessenta e quatro"],
    ["s390x", "ésse trezentos e noventa chiz"],
    ["LoongArch", "LoongArch"],
    ["LoongArch32", "LoongArch trinta e dois"],
    ["LoongArch64", "LoongArch sessenta e quatro"],
  ]
  for (const [name, expected] of cases) {
    assert.equal(cleanForSpeech(name), expected, name)
    assert.equal(cleanForSpeech(`\`${name}\``), expected, `inline ${name}`)
    assert.equal(cleanForSpeech(`${name}.`), `${expected}.`, `punctuation ${name}`)
    assert.equal(cleanForSpeech(expected), expected, `second pass ${name}`)
  }
  assert.equal(cleanForSpeech("Linux ARM64 permanece sem pacote suportado."), "Linux a érre ême sessenta e quatro permanece sem pacote suportado.")
  assert.equal(cleanForSpeech("ARM64", "en-US"), cleanForSpeech("`ARM64`", "en-US"))
})

test("Portuguese corrections require an explicitly Portuguese language", () => {
  const text = "Node e Node.js, setup, commit, SHA-256, ARM64, RISC-V e `9a29792`."
  const expected = "Nôde e Nôde, sé tâp, co mit, chá duzentos e cinquenta e seis, a érre ême sessenta e quatro, rísqui vê e nove, a, dois, nove, sete, nove, dois."
  for (const language of ["pt", "pt-BR", "pt-PT", "PT", "PT-br", "pt_BR", " pt "]) {
    assert.equal(cleanForSpeech(text, language), expected, language)
    assert.deepEqual(splitForSpeech(text, 320, language), [expected], language)
  }
})

test("Apple nomenclature reaches the speech pipeline without undefined", () => {
  assert.equal(cleanForSpeech("Rosetta 2 no M1"), "rozêta dois no éme um")
  assert.equal(cleanForSpeech("O MacBook usa Apple Silicon, macOS e SwiftUI."), "O méqui búqui usa Épou sílicom, méqui ôés e suífti iu ái.")
  assert.equal(cleanForSpeech("A IA respondeu."), "A i á respondeu.")
  assert.doesNotMatch(cleanForSpeech("IA, ID e iOS"), /undefined/)
})

test("other languages never receive manual Portuguese pronunciation or preprocessing", () => {
  const samples = [
    "Node Node.js setup commit typecheck git GitHub Python PyTorch Hugging Face model tokenizer toolkit CUDA C++ venv cpp",
    "SHA-256 ARM64 AArch64 RISC-V x86_64 `9a29792`",
    "`1234567` and `abcdefa`",
    "3 GB, 2 min, v1.2.3, src/tts.ts, a!=b, CPU GPU MLX",
  ]
  for (const language of ["en", "en-US", "de", "fr", "es", "it", "ru", "ja", "ko", "zh", "hi", "pa", "ar", "id", "bn", "ur", "auto", "", "AUTO"]) {
    for (const text of samples) {
      const expected = normalizeForSpeech(stripMarkdown(text), language).trim()
      assert.equal(cleanForSpeech(text, language), expected, `${language}: ${text}`)
      assert.deepEqual(splitForSpeech(text, 1000, language), [expected], `${language}: plan ${text}`)
    }
  }
})

test("auto preserves numbers and identifiers for language detection without Portuguese fallback", () => {
  const text = "**Node.js**, `SHA-256`, `ARM64`, `9a29792`, 256 and 3 GB."
  const expected = "Node.js, SHA-256, ARM64, 9a29792, 256 and 3 GB."
  for (const language of ["auto", "", "AUTO"]) {
    assert.equal(cleanForSpeech(text, language), expected)
    assert.equal(normalizeForSpeech("Node.js SHA-256 ARM64 256", language), "Node.js SHA-256 ARM64 256")
  }
  assert.equal(cleanForSpeech("Before.\n\n```sh\necho hello\n```\n\nAfter.", "auto"), "Before.\n\nAfter.")
})
