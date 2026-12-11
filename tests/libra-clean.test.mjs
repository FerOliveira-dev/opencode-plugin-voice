import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile } from "node:fs/promises"
import ts from "typescript"

const source = await readFile(new URL("../src/tts.ts", import.meta.url), "utf8")
const code = ts.transpileModule(source.replace(/^import[^\r\n]*[\r\n]+/gm, ""), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText
const { cleanForLibra } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`)

test("Libra omits branches paths and code without removing the actual summary", () => {
  const input = "PR criada: #86 — Sync manual assíncrono do serviço interno.\n\nBase: main\nBranch: fix/TASK-123-manual-sync\nStatus: aberta para revisão, não draft.\nValidação: 874 testes e lint aprovados.\nArquivo: `src/service.php`\n```php\nreturn $value;\n```\nSem deploy."
  const output = cleanForLibra(input)
  assert.ok(output.includes("#86"))
  assert.ok(output.includes("874 testes"))
  assert.ok(output.includes("Sem deploy."))
  assert.ok(output.includes("Base: main. Status:"))
  assert.ok(output.includes("Arquivo: código."))
  assert.doesNotMatch(output, /TASK-123|service.php|return|code block|Branch/)
})

test("Libra preserves dates decimal durations and inline natural language", () => {
  assert.equal(cleanForLibra("Em 10/12/2026: **0,50–0,94 s**. Voz `Aliya`."), "Em 10/12/2026: 0,50–0,94 s. Voz Aliya.")
})

test("Libra replaces file paths with código without leaving incomplete sentences", () => {
  for (const path of ["~/Downloads/libra-normalizacao-pr.wav", "`~/Downloads/libra-normalizacao-pr.wav`", "/Users/test/Downloads/sample.wav", "sample.wav"]) {
    assert.equal(cleanForLibra(`Salvei em ${path} para comparação auditiva.`), "Salvei em código para comparação auditiva.")
  }
  assert.equal(cleanForLibra("Salvei em ~/Downloads/sample.wav. Pode ouvir."), "Salvei em código. Pode ouvir.")
})

test("HTTP routes preserve the method instead of becoming files", () => {
  assert.equal(cleanForLibra("Implementei o serviço interno na nossa rota assíncrona POST /v1/items/sync."), "Implementei o serviço interno na nossa rota assíncrona POST.")
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE"]) {
    assert.equal(cleanForLibra(`Use ${method} /v1/items para consultar.`), `Use ${method} para consultar.`)
    assert.equal(cleanForLibra(`Rota ${method} \`/v1/items\`.`), `Rota ${method}.`)
  }
})

test("branch identifiers in prose are omitted without calling them files", () => {
  assert.equal(cleanForLibra("Está na branch fix/manual-sync, sem commit, push ou deploy."), "Está na branch, sem commit, push ou deploy.")
  assert.equal(cleanForLibra("Está na branch `fix/manual-sync`, sem deploy."), "Está na branch, sem deploy.")
})

test("slashes in prose are not code unless explicitly quoted", () => {
  assert.equal(cleanForLibra("Perto das métricas/contexto e entrada/saída."), "Perto das métricas/contexto e entrada/saída.")
  assert.equal(cleanForLibra("Use src/components na explicação."), "Use src/components na explicação.")
  assert.equal(cleanForLibra('Use "src/components" na explicação.'), "Use código na explicação.")
  assert.equal(cleanForLibra("Use `src/components` na explicação."), "Use código na explicação.")
  assert.equal(cleanForLibra("Editei src/service.php."), "Editei código.")
})

test("snake case survives markdown cleanup as separate words", () => {
  assert.equal(cleanForLibra("AWAITING_ANALYSIS e user_name. `code_title`. **INTERNAL_CREATED**."), "AWAITING ANALYSIS e user name. code title. INTERNAL CREATED.")
})

test("comparison operators survive markup cleanup", () => {
  assert.equal(cleanForLibra("a<=2 e a>=1. a!=b. a!==c."), "a menor ou igual a 2 e a maior ou igual a 1. a diferente de b. a diferente de c.")
})
