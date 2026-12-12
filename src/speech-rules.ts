/**
 * Manual PT-BR speech layer.
 *
 * `tts-normalize` already writes numbers, dates, money, percentages, time and
 * integer ranges as words. This module only covers what it does not:
 * storage units, durations, versions, HTTP, operators, snake_case, developer
 * vocabulary, curated pronunciation and acronym spelling.
 *
 * Order matters: `expandUnits` runs BEFORE tts-normalize (it needs the digits),
 * `applySpeechRules` runs AFTER (it only sees words and identifiers).
 */

export interface SpeechRuleOptions {
  /** `2x` -> "duas vezes". Off by default while under review. */
  multiplier?: boolean
  /** `404xx` -> "quatro zero quatro xis xis". Off by default while under review. */
  httpStatus?: boolean
}

const STORAGE_UNITS: Record<string, [string, string]> = {
  KiB: ["kibibyte", "kibibytes"],
  MiB: ["mebibyte", "mebibytes"],
  GiB: ["gibibyte", "gibibytes"],
  TiB: ["tebibyte", "tebibytes"],
  kB: ["kilobyte", "kilobytes"],
  KB: ["kilobyte", "kilobytes"],
  MB: ["megabyte", "megabytes"],
  GB: ["gigabyte", "gigabytes"],
  TB: ["terabyte", "terabytes"],
  PB: ["petabyte", "petabytes"],
  kb: ["kilobit", "kilobits"],
  Kb: ["kilobit", "kilobits"],
  Mb: ["megabit", "megabits"],
  Gb: ["gigabit", "gigabits"],
  Tb: ["terabit", "terabits"],
  Pb: ["petabit", "petabits"],
  B: ["byte", "bytes"],
  b: ["bit", "bits"],
  TFLOPs: ["teraflops", "teraflops"],
  GFlops: ["gigaflops", "gigaflops"],
  MFlops: ["megaflops", "megaflops"],
  kFlops: ["kiloflops", "kiloflops"],
  FLOPs: ["flops", "flops"],
  TFLOP: ["teraflop", "teraflop"],
  GFLOP: ["gigaflop", "gigaflop"],
  MFLOP: ["megaflop", "megaflop"],
  kFLOP: ["kiloflop", "kiloflop"],
  FLOP: ["flop", "flop"],
  GbE: ["gigabit por segundo", "gigabits por segundo"],
  MbE: ["megabit por segundo", "megabits por segundo"],
  kbE: ["kilobit por segundo", "kilobits por segundo"],
  bE: ["bit por segundo", "bits por segundo"],
  Bps: ["byte por segundo", "bytes por segundo"],
}

const DURATIONS: Record<string, [string, string]> = {
  ms: ["milissegundo", "milissegundos"],
  min: ["minuto", "minutos"],
  s: ["segundo", "segundos"],
}

const storagePattern = new RegExp(
  String.raw`(?<![\w.,])([-+]?\d+(?:[.,]\d+)?)\s*(${Object.keys(STORAGE_UNITS).sort((a, b) => b.length - a.length).join("|")})(/s)?(?!\w)`,
  "g",
)

const durationPattern = new RegExp(
  String.raw`(?<![\w.,])([-+]?\d+(?:[.,]\d+)?)\s*(ms|min|s)(?!\w)`,
  "g",
)

const versionPattern = /(?<![\w])(versão\s+)?v(\d+(?:\.\d+)*)(?![\w]|\.\d)/gi
const rangePattern = /(\d+(?:,\d+)?)\s*[–—]\s*(\d+(?:,\d+)?)/g
const multiplierPattern = /(?<![\w.,])(\d+(?:,\d+)?)\s*[x×](?!\w)/g

/** True for exactly one, including `1,0` and `1.0`. */
function isOne(value: string): boolean {
  return /^[-+]?1(?:[.,]0+)?$/.test(value)
}

/**
 * Rewrites units and versions into plain words before number normalization.
 * Keeps the digits untouched so tts-normalize stays the single source of
 * number spelling.
 */
export function expandUnits(text: string, options: SpeechRuleOptions = {}): string {
  let out = text

  out = out.replace(storagePattern, (_, number: string, unit: string, perSecond: string | undefined) => {
    const [singular, plural] = STORAGE_UNITS[unit]
    return `${number} ${isOne(number) ? singular : plural}${perSecond ? " por segundo" : ""}`
  })

  out = out.replace(durationPattern, (_, number: string, unit: string) => {
    const [singular, plural] = DURATIONS[unit]
    return `${number} ${isOne(number) ? singular : plural}`
  })

  out = out.replace(versionPattern, (_, prefix: string | undefined, version: string) => {
    return `${prefix ?? "versão "}${version.split(".").join(" ponto ")}`
  })

  out = out.replace(/\bPT[-‑–]BR\b/gi, "português do Brasil")
  out = out.replace(rangePattern, "$1 a $2")

  if (options.multiplier) out = out.replace(multiplierPattern, "$1 vezes")

  return out
}

const OPERATOR_SPEECH: Record<string, string> = {
  "!==": " diferente de ",
  "!=": " diferente de ",
  "<=": " menor ou igual a ",
  ">=": " maior ou igual a ",
}

const operatorPattern = /!==|!=|<=|>=/g

/**
 * Every curated pronunciation lives here: acronyms, domain terms and developer
 * vocabulary. Keys are matched as whole words, so `header` never matches
 * inside `headers`. `EXACT_CASE` lists keys that must match only in the stored
 * casing; the rest are case-insensitive.
 */
const SPOKEN_WORDS = {
  PR: "pê érre",
  MED: "méd",
  NSU: "ene ésse u",
  E2E: "é dois é",
  GMUD: "gê múdi",
  GMUDs: "gê múdis",
  CPU: "cêpêu",
  CPUs: "cêpêus",
  GPU: "gêpêu",
  GPUs: "gêpêus",
  SSD: "éssêssêdê",
  SSDs: "éssêssêdês",
  HDD: "hêdêdê",
  HDDs: "hêdêdês",
  WAV: "uêiv",
  RPC: "érrepêcê",
  src: "sórs",
  ID: "i dê",
  IDs: "i dês",
  AI: "êi ái",
  IA: "i á",
  DICT: "díquiti",
  CANCELLED: "kânsseld",
  CANCELED: "kânsseld",
  CREATED: "criêitid",
  REFUNDING: "rifândin",
  COMPLETED: "complítid",

  CMake: "cê mêique",
  PyTorch: "paitórti",
  GitHub: "guitirrâbe",
  git: "guiti",
  model: "mó dêl",
  codec: "códec",
  tokenizer: "toquenáizer",
  toolkit: "tôlquite",
  typecheck: "táipe tchék",
  setup: "sé tâp",
  SHA: "chá",
  ggml: "gê gê eme éle",
  q5: "quê cinco",
  large: "lárdji",
  Python: "páitom",
  R2: "érre dois",
  "Hugging Face": "Râguim Feice",
  Releases: "rilíssis",
  venv: "venvi",
  cpp: "cê pê pê",
  main: "mêin",
  internal: "intârnal",
  Contestation: "contêsteichan",
  PHPStan: "pê agá pê stén",
  cores: "córs",
  Node: "Nôde",
  "Node.js": "Nôde",
  NVIDIA: "ênevídia",

  // Apple nomenclature: devices, chips, systems and developer tools.
  Apple: "Épou",
  Mac: "méqui",
  MacBook: "méqui búqui",
  iMac: "ai méqui",
  iPhone: "aifôun",
  iPad: "aipédi",
  "Apple Watch": "Épou uótch",
  "Apple Silicon": "Épou sílicom",
  AirPods: "ér póds",
  "Vision Pro": "víjan pró",
  M1: "éme um",
  M2: "éme dois",
  M3: "éme três",
  M4: "éme quatro",
  iOS: "ái óés",
  iPadOS: "aipédi ôés",
  macOS: "méqui ôés",
  watchOS: "uótch ôés",
  tvOS: "tivi ôés",
  visionOS: "víjan ôés",
  Darwin: "dárvin",
  Rosetta: "rozêta",
  Swift: "suífti",
  SwiftUI: "suífti iu ái",
  Xcode: "équiz côud",
  "Objective-C": "obdjétivi cê",
  "App Store": "ép stór",
  TestFlight: "téstiflait",

  credit: "cré-di-ti", debit: "débit",
  code: "côud", title: "táitol", detail: "ditêil", details: "ditêils",
  sync: "sínc", draft: "dráft", lint: "línt", deploy: "diplói",
  branch: "bréntch", commit: "co mit", push: "púch", pull: "púl",
  merge: "mârdj", rebase: "ribêis", diff: "díf", patch: "pétch",
  build: "bíld", debug: "dibâg", bug: "bâg", release: "rilís",
  request: "ricuést", response: "rispóns", payload: "pêiloud",
  header: "héder", headers: "héders", body: "bódi", query: "cuíri",
  endpoint: "éndpoint", timeout: "táimaut", retry: "ritrái",
  callback: "cólbéc", webhook: "uébhuc", token: "tôuken",
  worker: "uârker", consumer: "consúmer", producer: "prodússer",
  queue: "quiú", topic: "tópic", cache: "kéch", batch: "bétch",
  stream: "strím", streaming: "strímin", buffer: "bâfer",
  mock: "móc", fixture: "fícstcher", assert: "assârt",
  framework: "frêimuârc", backend: "béquénd", frontend: "frânténd",
  rollback: "rôlbéc", fallback: "fólbéc", feature: "fítcher",
  flag: "flég", log: "lóg", logs: "lógs", docker: "dóquer",
  core: "cór", kernel: "kérnel", module: "módjul", plugin: "plâguin",
} satisfies Record<string, string>

const EXACT_CASE = new Set<keyof typeof SPOKEN_WORDS>([
  "PR", "MED", "NSU", "E2E", "GMUD", "CPU", "GPU", "WAV", "RPC", "src",
  "ID", "IDs", "DICT", "CANCELLED", "CANCELED", "CREATED",
  "REFUNDING", "COMPLETED",
  // `Mac` is a product; `MAC` is the network address and must stay an acronym.
  "Mac",
  // Kept case-sensitive as before the table was unified, so ordinary
  // Portuguese words such as `cores` keep their normal pronunciation.
  "Contestation", "PHPStan", "cores",
])

interface SpokenTerm {
  source: string
  spoken: string
}

interface SpokenTable {
  pattern: RegExp
  terms: Map<string, SpokenTerm>
}

/** Needs the digits untouched, so it runs before number normalization. */
const BEFORE_PATTERNS: SpokenTerm[] = [
  { source: String.raw`\bSHA-(?=\d+\b)`, spoken: "SHA " },
]

/** Patterns that must win over the plain word with the same prefix. */
const AFTER_PATTERNS: SpokenTerm[] = [
  { source: String.raw`\.venv\b`, spoken: " venvi" },
  { source: String.raw`\bCMake\s*\+\s*`, spoken: "cê mêique mais " },
  { source: String.raw`\.cpp\b`, spoken: " cê pê pê" },
  { source: String.raw`(?<![\w])C\+\+(?![\w])`, spoken: "cê mais mais" },
]

/**
 * One pass per table. Alternatives are ordered from the most specific to the
 * most general, so `Node.js` wins over `Node` and `.venv` over plain `venv`
 * without a second scan.
 */
function compileTerms(terms: SpokenTerm[], flags: string): SpokenTable {
  const source = terms.map((term, index) => `(?<t${index}>${term.source})`).join("|")
  return {
    pattern: new RegExp(source, flags),
    terms: new Map(terms.map((term, index) => [`t${index}`, term])),
  }
}

function applyTerms(text: string, table: SpokenTable): string {
  return text.replace(table.pattern, (match: string, ...rest: unknown[]) => {
    const groups = rest[rest.length - 1] as Record<string, string | undefined>
    for (const [name, term] of table.terms) if (groups[name] !== undefined) return term.spoken ?? match
    return match
  })
}

function spokenWord(key: keyof typeof SPOKEN_WORDS): SpokenTerm {
  return { source: String.raw`(?<![\w])${escapeRegExp(key)}(?![\w])`, spoken: SPOKEN_WORDS[key] }
}

const caseSensitiveWords = [...EXACT_CASE]
  .sort((a, b) => b.length - a.length)
  .map(spokenWord)

const caseInsensitiveWords = (Object.keys(SPOKEN_WORDS) as (keyof typeof SPOKEN_WORDS)[])
  .filter((key) => !EXACT_CASE.has(key))
  .sort((a, b) => b.length - a.length)
  .map(spokenWord)

const BEFORE_NORMALIZATION = compileTerms(BEFORE_PATTERNS, "gi")
const AFTER_NORMALIZATION = compileTerms([...AFTER_PATTERNS, ...caseInsensitiveWords], "gi")
const AFTER_NORMALIZATION_EXACT = compileTerms(caseSensitiveWords, "g")

/** Spoken letter names, shared by acronyms, architectures and hashes. */
export const LETTER_NAMES: Record<string, string> = Object.fromEntries(
  [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, index) => [
    letter,
    ["a", "bê", "cê", "dê", "ê", "éfe", "gê", "agá", "i", "jota", "cá", "éle", "ême", "êne", "o", "pê", "quê", "érre", "ésse", "tê", "u", "vê", "dáblio", "chiz", "ípsilon", "zê"][index],
  ]),
)

/** Spoken digits, shared by hash spelling in the TTS entry point. */
export const DIGIT_NAMES: Record<string, string> = {
  "0": "zero", "1": "um", "2": "dois", "3": "três", "4": "quatro",
  "5": "cinco", "6": "seis", "7": "sete", "8": "oito", "9": "nove",
}

/** Spoken name for one letter or digit. */
export function speakCharacter(character: string): string {
  return DIGIT_NAMES[character] ?? LETTER_NAMES[character.toUpperCase()] ?? character
}

/** Single spelling routine for acronyms, architectures and hashes. */
export function spellLetters(text: string): string {
  return [...text].map(speakCharacter).join(" ")
}

// Recognize architecture names, not arbitrary identifiers or parts of paths.
const architecturePattern = /(?<![\p{L}\p{N}_/\\.-])(?:x86(?:[_-](?:32|64))?|x(?:32|64)|amd64|i[3-6]86|ia[_-]?(?:32|64)|aarch(?:32|64)|arm(?:32|64|v[4-9](?:\.\d+)?[larm]?|hf|el)?|risc(?:[-_]?v(?:32|64|128)?)?|mips(?:32|64)?(?:el|le)?|(?:powerpc|ppc)(?:32|64)?(?:le|el)?|s390x?|sparc(?:32|64)?|loongarch(?:32|64)?)(?![\p{L}\p{N}_/\\-]|\.[\p{L}\p{N}])/giu

/** Word parts that are names, not initials, inside an architecture. */
const ARCHITECTURE_WORDS: Record<string, string> = {
  powerpc: "Power pê cê",
  aarch: "a Arch",
  loongarch: "LoongArch",
  risc: "rísqui",
  riscv: "rísqui vê",
}

/** Spell architecture initials, preserving word parts and numeric groups. */
export function expandArchitectures(text: string): string {
  return text.replace(architecturePattern, (name) => {
    const parts = name.replace(/(?<=\d)[_-](?=\d)/g, ",").match(/\d+|[a-z]+|[.,]/gi) ?? []
    return parts.map((part) => {
      if (part === ".") return "ponto"
      if (part === "," || /^\d+$/.test(part)) return part
      return ARCHITECTURE_WORDS[part.toLowerCase()] ?? spellLetters(part)
    }).join(" ").replace(/ +,/g, ",")
  })
}

/** Uppercase alone cannot tell an acronym from a word or an identifier. */
const UPPERCASE_WORDS = new Set([
  "AWAITING", "ANALYSIS", "CUDA",
  "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE",
  "PENDING", "RECEIVED", "SETTLED", "UNSETTLED", "BLOCKED", "REVOKED",
  "FAILED", "ERROR", "SUCCESS", "OPEN", "CLOSED", "DONE", "READY", "RUNNING",
  "ACTIVE", "INACTIVE", "APPROVED", "REJECTED", "REFUNDED", "EXTERNAL",
  "STATUS", "TRUE", "FALSE", "NULL", "SELECT", "INSERT", "UPDATE", "FROM", "WHERE",
  "PARA", "COM", "SEM", "TESTE", "TESTES", "CODIGO", "LOCAL", "BASE", "OK", "RAM",
])

const HTTP_STATUS_DIGITS = ["um", "dois", "três", "quatro", "cinco"]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Collapses the whitespace left behind by the rewrites above. */
function tidySpacing(text: string): string {
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/ +([,.;:!?])/g, "$1")
    .replace(/([,;:])\s*(?=[,.;:!?])/g, "")
    .trim()
}

const WEB_TERMS: Record<string, string> = {
  HTTPS: "agá tê tê pê ésse",
  HTTP: "agá tê tê pê",
}

/**
 * Paths and file names are spoken as their own words, never as raw symbols:
 * `tests/speech-rules.test.mjs` -> "tests speech rules test". URLs keep only
 * their last path segment, because spelling a whole address is noise.
 */
const FILE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "mjs", "cjs", "jsx", "json", "jsonc", "py", "md", "wav", "mp3",
  "bin", "log", "sh", "yml", "yaml", "toml", "ini", "txt", "csv", "png", "jpg",
  "jpeg", "svg", "html", "css", "lock", "safetensors", "onnx", "wasm",
])

const LEAD_PUNCTUATION = /^[([{"'«“‘]+/
const TRAIL_PUNCTUATION = /[)\]}"'»”’.,;:!?]+$/

function isSymbol(token: string): boolean {
  const bare = token.replace(TRAIL_PUNCTUATION, "").replace(LEAD_PUNCTUATION, "")
  if (!bare) return false
  // Dates, versions and fractions are numbers, not paths.
  if (/^\d+(?:[\/.]\d+)+$/.test(bare)) return false
  if (/[/\\~]/.test(bare)) return true
  const dot = bare.lastIndexOf(".")
  return dot > 0 && FILE_EXTENSIONS.has(bare.slice(dot + 1).toLowerCase())
}

/** Path, URL or file name -> plain words with no symbols at all. */
function spokenSymbol(core: string): string {
  const isUrl = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(core) || /^www\./i.test(core)
  const value = core
    .replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[?#]/)[0]

  // A URL keeps only its path; the host is never spoken.
  let parts = value.split(/[/\\]/).filter(Boolean)
  if (isUrl) {
    const slash = value.indexOf("/")
    parts = slash < 0 ? [] : value.slice(slash + 1).split("/").filter(Boolean)
  }

  const tail = parts.pop() ?? ""
  const filename = tail.split(".")
  // A file is spoken by its name only; directories are screen information.
  const isFile = filename.length > 1 && FILE_EXTENSIONS.has(filename[filename.length - 1].toLowerCase())
  if (isFile) filename.pop()

  return [...(isFile ? [] : parts), ...filename]
    .join(" ")
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/[ \t]+/g, " ")
    .trim()
}

/**
 * Rewrites every path-like token into words before normalization, so Libra
 * never receives `/`, `\`, `-`, `_` or file extensions.
 */
export function expandSymbols(text: string): string {
  return tidySpacing(
    text.replace(/\S+/g, (token) => {
      if (!isSymbol(token)) return token
      const lead = token.match(LEAD_PUNCTUATION)?.[0] ?? ""
      const trail = token.match(TRAIL_PUNCTUATION)?.[0] ?? ""
      const core = token.slice(lead.length, token.length - trail.length)
      const spoken = spokenSymbol(core)
      return spoken ? `${lead}${spoken}${trail}` : ""
    }),
  )
}

/** Protects identifier-like tokens so word rules never touch them. */
function withSymbolsProtected(text: string, run: (input: string) => string): string {
  const saved: string[] = []
  const masked = text.replace(/\S+/g, (token) => {
    if (!isSymbol(token)) return token
    saved.push(token)
    return `\u0001${saved.length - 1}\u0001`
  })
  const result = run(masked)
  return result.replace(/\u0001(\d+)\u0001/g, (_, index: string) => saved[Number(index)] ?? "")
}

/**
 * Word-level rules that only make sense after numbers became words.
 * Identifiers, paths and file names are masked for the whole pass.
 */
export function applyBeforeNormalization(text: string): string {
  return applyTerms(text, BEFORE_NORMALIZATION)
}

export function applySpeechRules(text: string, options: SpeechRuleOptions = {}): string {
  return withSymbolsProtected(text, (input) => {
    let out = input

    out = out.replace(operatorPattern, (operator) => OPERATOR_SPEECH[operator])
    out = out.replace(/(?<![\w])x(?=\s*=\s)/g, "xis")
    out = out.replace(/(?<![=!<>])=(?!=)/g, " igual a ")

    out = out.replace(/\bHTTPS?\b/g, (term) => WEB_TERMS[term])

    out = out.replace(/(?<=[^\W_])_+(?=[^\W_])/g, " ")

    out = applyTerms(out, AFTER_NORMALIZATION_EXACT)
    out = applyTerms(out, AFTER_NORMALIZATION)

    out = out.replace(
      /(?<![\w/.-])[A-Z]{2,8}(?![\w/-]|\.[A-Za-z0-9])/g,
      (word) => {
        if (UPPERCASE_WORDS.has(word)) return word
        if (word.length >= 6 && /^[A-F]+$/.test(word)) return word
        return spellLetters(word)
      },
    )

    if (options.httpStatus) {
      out = out.replace(/\b([1-5])[xX]{2}\b/g, (_, digit: string) => `${HTTP_STATUS_DIGITS[Number(digit) - 1]} xis xis`)
    }

    return tidySpacing(out)
  })
}
