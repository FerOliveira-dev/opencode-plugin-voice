import assert from "node:assert/strict"
import { test } from "node:test"
import { build } from "esbuild"

const bundled = await build({
  entryPoints: ["src/speech-rules.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
})
const { expandArchitectures, expandSymbols, expandUnits, applySpeechRules } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
)

/** One row per surviving manual rule: [name, input, expected]. */
const KEPT = [
  ["1 · operador diferente de", "a != b", "a diferente de b"],
  ["1 · operador diferente de estrito", "a !== b", "a diferente de b"],
  ["1 · menor ou igual", "a <= 2", "a menor ou igual a 2"],
  ["1 · maior ou igual", "a >= 2", "a maior ou igual a 2"],
  ["28 · igualdade isolada", "x = 1", "xis igual a 1"],
  ["3 · snake_case vira espaço", "minha_variavel", "minha variavel"],
  ["11 · HTTPS soletrado", "HTTPS", "agá tê tê pê ésse"],
  ["11 · HTTP soletrado", "HTTP", "agá tê tê pê"],
  ["8 · termo do domínio main", "main", "mêin"],
  ["8 · venv pronunciado venvi", "venv", "venvi"],
  ["8 · qualquer extensão .cpp pronuncia letras", "arquivo.cpp", "arquivo cê pê pê"],
  ["8 · cpp isolado pronuncia letras", "cpp", "cê pê pê"],
  ["8 · C++ pronuncia cê mais mais", "C++", "cê mais mais"],
  ["8 · termo do domínio internal", "internal", "intârnal"],
  ["8 · termo do domínio Contestation", "Contestation", "contêsteichan"],
  ["8 · termo do domínio PHPStan", "PHPStan", "pê agá pê stén"],
  ["6 · pronúncia GPU", "GPU", "gêpêu"],
  ["6 · pronúncia RPC", "RPC", "érrepêcê"],
  ["6 · pronúncia IDs antes de ID", "IDs", "i dês"],
  ["6 · várias siglas exatas na mesma frase", "ID, GPU e PR", "i dê, gêpêu e pê érre"],
  ["6 · src lido como source", "src", "sórs"],
  ["31 · termo de dev deploy", "deploy", "diplói"],
  ["31 · termo de dev build", "build", "bíld"],
  ["31 · termo de dev docker", "Docker", "dóquer"],
  ["31 · termo de dev com maiúscula", "Deploy", "diplói"],
  ["34 · sigla isolada", "RPC", "érrepêcê"],
  ["33 · whitelist não soletra", "PENDING", "PENDING"],
  ["33 · whitelist não soletra GET", "GET", "GET"],
  ["33 · CUDA pronunciado como palavra", "CUDA", "CUDA"],
  ["33 · hexadecimal não é sigla", "DEADBE", "DEADBE"],
  ["41 · IA é soletrada, nunca undefined", "IA", "i á"],
]

for (const [name, input, expected] of KEPT) {
  test(`regra ${name}`, () => {
    assert.equal(applySpeechRules(input), expected)
  })
}

test("regra 4 · duração com singular e plural", () => {
  assert.equal(expandUnits("1 s"), "1 segundo")
  assert.equal(expandUnits("2 s"), "2 segundos")
  assert.equal(expandUnits("500 ms"), "500 milissegundos")
  assert.equal(expandUnits("3 min"), "3 minutos")
})

test("regra 4 · faixa de duração com vírgula decimal", () => {
  assert.equal(expandUnits("0,50–0,94 s"), "0,50 a 0,94 segundos")
})

test("regra 20 · unidades de armazenamento", () => {
  assert.equal(expandUnits("1 GB"), "1 gigabyte")
  assert.equal(expandUnits("512 GB"), "512 gigabytes")
  assert.equal(expandUnits("10 MB/s"), "10 megabytes por segundo")
  assert.equal(expandUnits("1 TB"), "1 terabyte")
})

test("regra 21 · versões", () => {
  assert.equal(expandUnits("v1.2.3"), "versão 1 ponto 2 ponto 3")
  assert.equal(expandUnits("versão v2"), "versão 2")
  assert.equal(expandUnits("v2.1"), "versão 2 ponto 1")
})

test("regra 24 · PT-BR", () => {
  assert.equal(expandUnits("PT-BR"), "português do Brasil")
  assert.equal(expandUnits("pt-br"), "português do Brasil")
})

test("regra 6 · src em caminho de pasta", () => {
  assert.equal(applySpeechRules(expandSymbols("src/components")), "sórs components")
  assert.equal(applySpeechRules(expandSymbols("a pasta src e dist")), "a pasta sórs e dist")
})

test("regra 30 · espaço antes de pontuação", () => {
  assert.equal(applySpeechRules("Olá , mundo !"), "Olá, mundo!")
})

test("caminhos viram palavras, sem símbolo nenhum", () => {
  assert.equal(expandSymbols("tests/speech-rules.test.mjs"), "speech rules test")
  assert.equal(expandSymbols("src/tts.ts"), "tts")
  assert.equal(expandSymbols("~/Downloads/sample.wav"), "sample")
  assert.equal(expandSymbols("./tools/voice-setup-cli/install.py"), "install")
  assert.equal(expandSymbols("C:\\Users\\fernando\\main.ts"), "main")
  assert.equal(expandSymbols("package-lock.json"), "package lock")
  assert.equal(expandSymbols("src/components"), "src components")
  assert.equal(expandSymbols("fix/manual-sync"), "fix manual sync")
})

test("pontuação ao redor do caminho é preservada", () => {
  assert.equal(expandSymbols("Arquivos tts.ts, pocket.ts e voice.ts."), "Arquivos tts, pocket e voice.")
  assert.equal(expandSymbols("(veja src/tts.ts)"), "(veja tts)")
})

test("URL mantém só o último segmento", () => {
  assert.equal(expandSymbols("https://example.com/docs"), "docs")
  assert.equal(expandSymbols("https://example.com"), "")
})

test("regras em revisão ficam desligadas por padrão", () => {
  assert.equal(expandUnits("2x"), "2x")
  assert.equal(applySpeechRules("2xx"), "2xx")
  assert.equal(expandUnits("2x", { multiplier: true }), "2 vezes")
  assert.equal(applySpeechRules("2xx", { httpStatus: true }), "dois xis xis")
})

test("normalização de número não é duplicada", () => {
  assert.equal(applySpeechRules("mil duzentos e trinta e quatro reais"), "mil duzentos e trinta e quatro reais")
  assert.equal(applySpeechRules("dez de dezembro de dois mil e vinte e seis"), "dez de dezembro de dois mil e vinte e seis")
})

test("architecture expansion spells letters and leaves numeric groups for the normalizer", () => {
  assert.equal(expandArchitectures("ARM64 x86_64 AMD64 aarch64"), "a érre ême 64 chiz 86, 64 a ême dê 64 a Arch 64")
  assert.equal(expandArchitectures("PowerPC PowerPC64LE AArch32"), "Power pê cê Power pê cê 64 éle ê a Arch 32")
  assert.equal(expandArchitectures("LoongArch LoongArch32 loongarch64"), "LoongArch LoongArch 32 LoongArch 64")
  assert.equal(expandArchitectures("ARMv8.1 RISC-V riscv64 PPC64LE s390x"), "a érre ême vê 8 ponto 1 rísqui vê rísqui vê 64 pê pê cê 64 éle ê ésse 390 chiz")
  for (const text of ["my_arm64", "arm64worker", "x86_64-linux-gnu", "src/arm64.ts", "https://example.com/arm64", "9a29792", "RTX4070", "SHA-256"]) {
    assert.equal(expandArchitectures(text), text)
  }
})

test("Apple nomenclature · devices, chips and systems", () => {
  const cases = [
    ["Apple", "Épou"],
    ["Mac", "méqui"],
    ["MacBook", "méqui búqui"],
    ["iMac", "ai méqui"],
    ["iPhone", "aifôun"],
    ["iPad", "aipédi"],
    ["Apple Watch", "Épou uótch"],
    ["Apple Silicon", "Épou sílicom"],
    ["AirPods", "ér póds"],
    ["Vision Pro", "víjan pró"],
    ["M1", "éme um"],
    ["M2", "éme dois"],
    ["M3", "éme três"],
    ["M4", "éme quatro"],
    ["iOS", "ái óés"],
    ["iPadOS", "aipédi ôés"],
    ["macOS", "méqui ôés"],
    ["watchOS", "uótch ôés"],
    ["tvOS", "tivi ôés"],
    ["visionOS", "víjan ôés"],
    ["Darwin", "dárvin"],
    ["Rosetta", "rozêta"],
  ]
  for (const [input, expected] of cases) assert.equal(applySpeechRules(input), expected)
})

test("Apple nomenclature · developer tools", () => {
  const cases = [
    ["Swift", "suífti"],
    ["SwiftUI", "suífti iu ái"],
    ["Xcode", "équiz côud"],
    ["Objective-C", "obdjétivi cê"],
    ["App Store", "ép stór"],
    ["TestFlight", "téstiflait"],
  ]
  for (const [input, expected] of cases) assert.equal(applySpeechRules(input), expected)
})

test("Apple nomenclature · MAC address stays an acronym", () => {
  assert.equal(applySpeechRules("MAC e Mac"), "ême a cê e méqui")
})
