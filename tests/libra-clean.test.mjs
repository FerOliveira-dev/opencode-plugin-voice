import assert from "node:assert/strict"
import { test } from "node:test"
import { build } from "esbuild"

const bundled = await build({ entryPoints: ["src/tts.ts"], bundle: true, platform: "node", format: "esm", write: false })
const { cleanForSpeech, stripMarkdown, splitForSpeech } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
)

test("tables are layout, never speech, with or without outer pipes", () => {
  const piped = "Resumo:\n\n| Arquivo | Status |\n|---|---|\n| src/a.ts | ok |\n| src/b.ts | falhou |\n\nFim."
  const bare = "Resumo:\n\nArquivo | Status\n--- | ---\na.ts | ok\nb.ts | falhou\n\nFim."
  for (const input of [piped, bare]) {
    assert.equal(cleanForSpeech(input), "Resumo:\n\nFim.")
    assert.deepEqual(splitForSpeech(input), ["Resumo:", "Fim."])
  }
})

test("fenced code blocks are layout, never speech", () => {
  assert.equal(cleanForSpeech("Antes.\n\n```js\nconsole.log(1)\n```\n\nDepois."), "Antes.\n\nDepois.")
  assert.deepEqual(splitForSpeech("Antes.\n\n```js\nconsole.log(1)\n```\n\nDepois."), ["Antes.", "Depois."])
})

test("Markdown structure becomes Portuguese prose, not English labels", () => {
  assert.equal(stripMarkdown("## Título\n\n**Negrito** e *itálico*."), "Título\n\nNegrito e itálico.")
  assert.equal(cleanForSpeech("## Título\n\n**Negrito** e *itálico*."), "Título\n\nNegrito e itálico.")
  assert.equal(cleanForSpeech("Veja [docs](https://example.com)."), "Veja docs.")
  assert.equal(cleanForSpeech("1. Build\n2. Test"), "bíld\n\nTest")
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

test("single line breaks become comma pauses without duplicating punctuation", () => {
  assert.equal(cleanForSpeech("Primeira linha\nsegunda linha."), "Primeira linha,\nsegunda linha.")
  assert.equal(cleanForSpeech("Primeira frase.\nSegunda frase."), "Primeira frase.\nSegunda frase.")
  assert.deepEqual(splitForSpeech("Primeira linha\nsegunda linha."), ["Primeira linha,", "segunda linha."])
})

test("technical terms use their curated spoken forms after normalization", () => {
  assert.equal(cleanForSpeech("Node e Node.js."), "Nôde e Nôde.")
  assert.equal(cleanForSpeech("GitHub"), "guitirrâbe")
  assert.equal(cleanForSpeech("Hugging Face"), "Râguim Feice")
  assert.equal(cleanForSpeech("Python"), "páitom")
  assert.equal(cleanForSpeech("PyTorch"), "paitórti")
  assert.equal(cleanForSpeech("model"), "mó dêl")
  assert.equal(cleanForSpeech("venv, whisper.cpp ou llama.cpp."), "venvi, whisper cê pê pê ou llama cê pê pê.")
  assert.equal(cleanForSpeech("arquivo.cpp"), "arquivo cê pê pê")
  assert.equal(cleanForSpeech("cpp e C++."), "cê pê pê e cê mais mais.")
  assert.equal(cleanForSpeech("tokenizer"), "toquenáizer")
  assert.equal(cleanForSpeech("toolkit"), "tôlquite")
  assert.equal(
    cleanForSpeech("Node.js com .venv, PyTorch, model, codec, tokenizer e CMake + C++ compiler."),
    "Nôde com venvi, paitórti, mó dêl, códec, toquenáizer e cê mêique mais cê mais mais compiler.",
  )
  assert.equal(cleanForSpeech("PyTorch/MLX."), "paitórti ême éle xis.")
})
