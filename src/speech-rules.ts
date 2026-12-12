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

const OPERATORS: [RegExp, string][] = [
  [/!==/g, " diferente de "],
  [/!=/g, " diferente de "],
  [/<=/g, " menor ou igual a "],
  [/>=/g, " maior ou igual a "],
]

const DOMAIN_TERMS: [RegExp, string][] = [
  [/([\p{L}\p{N}])\.venv\b/giu, "$1 venvi"],
  [/(?<![\w])\.venv\b/gi, "venvi"],
  [/\bCMake\s*\+\s*/gi, "cê mêique mais "],
  [/\bCMake\b/gi, "cê mêique"],
  [/\bPyTorch\b/gi, "paitórti"],
  [/\bGitHub\b/gi, "guitirrâbe"],
  [/\bgit\b/gi, "guiti"],
  [/\bmodel\b/gi, "mó dêl"],
  [/\bcodec\b/gi, "códec"],
  [/\btokenizer\b/gi, "toquenáizer"],
  [/\btoolkit\b/gi, "tôlquite"],
  [/\btypecheck\b/gi, "táipe tchék"],
  [/\bsetup\b/gi, "sé tâp"],
  [/\bSHA\b/gi, "chá"],
  [/\bggml\b/gi, "gê gê eme éle"],
  [/\bq5\b/gi, "quê cinco"],
  [/\blarge\b/gi, "lárdji"],
  [/\bPython\b/gi, "páitom"],
  [/\bR2\b/gi, "érre dois"],
  [/\bHugging Face\b/gi, "Râguim Feice"],
  [/\bReleases\b/gi, "rilíssis"],
  [/\bvenv\b/gi, "venvi"],
  [/\.cpp\b/gi, " cê pê pê"],
  [/\bcpp\b/gi, "cê pê pê"],
  [/(?<![\w])C\+\+(?![\w])/gi, "cê mais mais"],
  [/\bmain\b/gi, "mêin"],
  [/\binternal\b/gi, "intârnal"],
  [/\bContestation\b/g, "contêsteichan"],
  [/\bPHPStan\b/g, "pê agá pê stén"],
]

/** Curated hints for the Portuguese frontend. Not translations, not IPA. */
const PRONUNCIATION: Record<string, string> = {
  PR: "pê érre",
  MED: "méd",
  NSU: "ene ésse u",
  E2E: "é dois é",
  GMUD: "gê múdi",
  CPU: "cê pê u",
  GPU: "gê pê u",
  WAV: "uêiv",
  RPC: "érre pê cê",
  src: "sórs",
  ID: "i dê",
  IDs: "i dês",
  DICT: "díquiti",
  CANCELLED: "kânsseld",
  CANCELED: "kânsseld",
  CREATED: "criêitid",
  REFUNDING: "rifândin",
  COMPLETED: "complítid",
}

/** ~70 developer terms that the Portuguese frontend mispronounces. */
const DEVELOPER_WORDS: Record<string, string> = {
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
}

const LETTER_NAMES: Record<string, string> = Object.fromEntries(
  [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, index) => [
    letter,
    ["a", "bê", "cê", "dê", "e", "éfe", "gê", "agá", "i", "jota", "cá", "éle", "ême", "êne", "o", "pê", "quê", "érre", "ésse", "tê", "u", "vê", "dáblio", "chiz", "ípsilon", "zê"][index],
  ]),
)

// Recognize architecture names, not arbitrary identifiers or parts of paths.
const architecturePattern = /(?<![\p{L}\p{N}_/\\.-])(?:x86(?:[_-](?:32|64))?|x(?:32|64)|amd64|i[3-6]86|ia[_-]?(?:32|64)|aarch(?:32|64)|arm(?:32|64|v[4-9](?:\.\d+)?[larm]?|hf|el)?|risc(?:[-_]?v(?:32|64|128)?)?|mips(?:32|64)?(?:el|le)?|(?:powerpc|ppc)(?:32|64)?(?:le|el)?|s390x?|sparc(?:32|64)?|loongarch(?:32|64)?)(?![\p{L}\p{N}_/\\-]|\.[\p{L}\p{N}])/giu

/** Spell architecture initials, preserving word parts and numeric groups. */
export function expandArchitectures(text: string): string {
  return text.replace(architecturePattern, (name) => {
    const parts = name.replace(/(?<=\d)[_-](?=\d)/g, ",").match(/\d+|[a-z]+|[.,]/gi) ?? []
    return parts.map((part) => {
      if (part === ".") return "ponto"
      if (part === "," || /^\d+$/.test(part)) return part
      if (part.toLowerCase() === "powerpc") return "Power pê cê"
      if (part.toLowerCase() === "aarch") return "a Arch"
      if (part.toLowerCase() === "loongarch") return "LoongArch"
      if (part.toLowerCase() === "risc") return "rísqui"
      if (part.toLowerCase() === "riscv") return "rísqui vê"
      return [...part.toUpperCase()].map((letter) => letter === "E" ? "ê" : LETTER_NAMES[letter]).join(" ")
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
  "PARA", "COM", "SEM", "TESTE", "TESTES", "CODIGO", "LOCAL", "BASE", "OK",
])

const HTTP_STATUS_DIGITS = ["um", "dois", "três", "quatro", "cinco"]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function replaceWords(text: string, words: Record<string, string>, flags: string): string {
  const keys = Object.keys(words).sort((a, b) => b.length - a.length)
  const pattern = new RegExp(String.raw`(?<![\w])(${keys.map(escapeRegExp).join("|")})(?![\w])`, `${flags}g`)
  const lower = flags.includes("i") ? Object.fromEntries(Object.entries(words).map(([key, value]) => [key.toLowerCase(), value])) : words
  return text.replace(pattern, (match) => lower[match] ?? lower[match.toLowerCase()] ?? match)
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
  return text
    .replace(/\S+/g, (token) => {
      if (!isSymbol(token)) return token
      const lead = token.match(LEAD_PUNCTUATION)?.[0] ?? ""
      const trail = token.match(TRAIL_PUNCTUATION)?.[0] ?? ""
      const core = token.slice(lead.length, token.length - trail.length)
      const spoken = spokenSymbol(core)
      return spoken ? `${lead}${spoken}${trail}` : ""
    })
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/ +([,.;:!?])/g, "$1")
    .replace(/([,;:])\s*(?=[,.;:!?])/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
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
export function applySpeechRules(text: string, options: SpeechRuleOptions = {}): string {
  return withSymbolsProtected(text, (input) => {
    let out = input

    for (const [pattern, replacement] of OPERATORS) out = out.replace(pattern, replacement)
    out = out.replace(/(?<![\w])x(?=\s*=\s)/g, "xis")
    out = out.replace(/(?<![=!<>])=(?!=)/g, " igual a ")

    out = out.replace(/\bHTTPS\b/g, "agá tê tê pê ésse")
    out = out.replace(/\bHTTP\b/g, "agá tê tê pê")

    out = out.replace(/(?<=[^\W_])_+(?=[^\W_])/g, " ")

    for (const [pattern, replacement] of DOMAIN_TERMS) out = out.replace(pattern, replacement)

    out = replaceWords(out, PRONUNCIATION, "")
    out = replaceWords(out, DEVELOPER_WORDS, "i")

    out = out.replace(
      /(?<![\w/.-])[A-Z]{2,8}(?![\w/-]|\.[A-Za-z0-9])/g,
      (word) => {
        if (UPPERCASE_WORDS.has(word)) return word
        if (word.length >= 6 && /^[A-F]+$/.test(word)) return word
        return [...word].map((letter) => LETTER_NAMES[letter]).join(" ")
      },
    )

    if (options.httpStatus) {
      out = out.replace(/\b([1-5])[xX]{2}\b/g, (_, digit: string) => `${HTTP_STATUS_DIGITS[Number(digit) - 1]} xis xis`)
    }

    return out
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\s+([,.!?;:])/g, "$1")
      .trim()
  })
}
