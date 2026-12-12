import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { marked, type Token } from "marked"
import { initSync } from "../tools/tts-normalize/tts_normalize.js"
import { synthesizePocket } from "./pocket"
import type { TtsSettings } from "./settings"
import { applyBeforeNormalization, applySpeechRules, expandArchitectures, expandSymbols, expandUnits, speakCharacter } from "./speech-rules"

/**
 * Text normalization is delegated to tts-normalize (MIT, WebAssembly), the
 * normalizer used by pocket-tts-server. It writes numbers, dates, times,
 * money and abbreviations as words in the target language. It does not
 * invent spoken labels for Markdown, so `marked` only extracts the prose.
 */
function wasmPath(): string {
  if (import.meta.url.startsWith("file:")) {
    return fileURLToPath(new URL("../tools/tts-normalize/tts_normalize.wasm", import.meta.url))
  }
  return join(process.cwd(), "tools/tts-normalize/tts_normalize.wasm")
}

const normalizer = initSync(readFileSync(wasmPath()))

/** Only a whole hexadecimal inline-code span is treated as a spoken hash. */
function spellInlineHash(text: string): string {
  if (!/^[a-f\d]{7,64}$/i.test(text)) return text
  return [...text.toLowerCase()].map(speakCharacter).join(", ")
}

function collect(tokens: Token[], out: string[], spellHashes: boolean): void {
  for (const token of tokens) {
    switch (token.type) {
      case "space":
        out.push("\n\n")
        break
      // Tables and fenced code are layout, not speech.
      case "table":
      case "code":
      case "hr":
      case "html":
      case "def":
      case "image":
        break
      case "list":
        for (const item of token.items) {
          collect(item.tokens, out, spellHashes)
          out.push("\n\n")
        }
        break
      case "paragraph":
      case "heading":
      case "blockquote":
        if ("tokens" in token && token.tokens) collect(token.tokens, out, spellHashes)
        else if ("text" in token && typeof token.text === "string") out.push(token.text)
        out.push("\n")
        break
      case "br":
        out.push("\n")
        break
      case "codespan":
        out.push(spellHashes ? spellInlineHash(token.text) : token.text)
        break
      default:
        if ("tokens" in token && token.tokens) collect(token.tokens, out, spellHashes)
        else if ("text" in token && typeof token.text === "string") out.push(token.text)
    }
  }
}

function markdownProse(text: string, spellHashes: boolean): string {
  const tokens = marked.lexer(text.replace(/\r\n?/g, "\n"), { gfm: true })
  const out: string[] = []
  collect(tokens, out, spellHashes)
  return out
    .join("")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Markdown in, plain prose out. No spoken labels are added. */
export function stripMarkdown(text: string): string {
  return markdownProse(text, false)
}

/** Only an explicitly Portuguese locale enables the manual PT-BR layer. */
function isPortuguese(language: string): boolean {
  return /^pt(?:[-_][a-z0-9]+)*$/i.test(language.trim())
}

/** Normalize in the selected language; auto must not implicitly become Portuguese. */
export function normalizeForSpeech(text: string, language = "pt-BR"): string {
  const locale = language.trim()
  if (!locale || locale.toLowerCase() === "auto") return text
  return normalizer.normalize(text, isPortuguese(locale) ? "pt-BR" : locale)
}

/** A line break closes the previous sentence with a full stop, so Libra pauses. */
function addLineBreakPauses(text: string): string {
  const withStops = text.replace(/[ \t]*\n+[ \t]*/g, (boundary, offset: number) => {
    const lineBreaks = (boundary.match(/\n/g) ?? []).length
    const before = text.slice(0, offset).trimEnd()
    const after = text.slice(offset + boundary.length).trimStart()
    if (!before || !after) return boundary
    const stop = /[.!?…]$/.test(before) ? "" : "."
    return `${stop}${lineBreaks > 1 ? "\n\n" : "\n"}`
  })
  // A comma, semicolon or colon right before the inserted stop would read as two pauses.
  return withStops.replace(/([,;:]+)[ \t]*(?=\.)/g, "")
}

/**
 * The text that should reach Libra: prose without Markdown, normalized for
 * speech. PT-BR also gets the manual layer: paths become words, units run
 * before number normalization, then the word-level rules run after it.
 */
export function cleanForSpeech(text: string, language = "pt-BR"): string {
  const portuguese = isPortuguese(language)
  const prose = addLineBreakPauses(markdownProse(text, portuguese))
  if (!portuguese) return normalizeForSpeech(prose, language).trim()
  const prepared = applyBeforeNormalization(prose)
  return applySpeechRules(normalizeForSpeech(expandUnits(expandSymbols(expandArchitectures(prepared))), language))
}

function splitLongSentence(sentence: string, maxChars: number): string[] {
  if (sentence.length <= maxChars) return [sentence]
  const parts: string[] = []
  let rest = sentence
  while (rest.length > maxChars) {
    let cut = Math.max(
      rest.lastIndexOf(", ", maxChars),
      rest.lastIndexOf("; ", maxChars),
      rest.lastIndexOf(": ", maxChars),
      rest.lastIndexOf(" ", maxChars),
    )
    if (cut < maxChars * 0.4) cut = maxChars
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts.filter(Boolean)
}

/**
 * Splits a reply into speakable chunks with no character limit on the reply:
 * paragraphs, then sentences, then a hard split only for giant sentences.
 * The concatenation of the chunks preserves every spoken word.
 */
export function splitForSpeech(text: string, maxChars = 320, language = "pt-BR"): string[] {
  const cleaned = cleanForSpeech(text, language)
  const paragraphs = cleaned
    .split(/\n+/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean)

  const chunks: string[] = []
  for (const paragraph of paragraphs) {
    const sentences = paragraph.split(/(?<=[.!?…])\s+/)
    let current = ""
    for (const sentence of sentences) {
      for (const piece of splitLongSentence(sentence, maxChars)) {
        if (!piece) continue
        if (!current) {
          current = piece
          continue
        }
        if (current.length + 1 + piece.length <= maxChars) {
          current = `${current} ${piece}`
        } else {
          chunks.push(current)
          current = piece
        }
      }
    }
    if (current) chunks.push(current)
  }

  return chunks
}

export async function synthesize(text: string, tts: TtsSettings, signal?: AbortSignal): Promise<Buffer> {
  return synthesizePocket([cleanForSpeech(text, tts.libraLanguage ?? "")], signal, { engine: "libra", voice: tts.voice, style: tts.libraStyle, lang: tts.libraLanguage, pace: tts.libraPace, seed: tts.libraSeed, temperature: tts.libraTemperature, gap: tts.libraGap })
}

export async function streamSpeech(text: string, tts: TtsSettings, write: (chunk: Buffer) => void, signal?: AbortSignal): Promise<void> {
  await synthesizePocket([cleanForSpeech(text, tts.libraLanguage ?? "")], signal, {
    engine: "libra", voice: tts.voice, style: tts.libraStyle, lang: tts.libraLanguage, pace: tts.libraPace, seed: tts.libraSeed, temperature: tts.libraTemperature, gap: tts.libraGap,
    onAudio: (pcm) => { const header = Buffer.alloc(4); header.writeUInt32LE(pcm.length); write(Buffer.concat([header, pcm])) },
  })
  write(Buffer.alloc(4))
}

export function ttsMimeType(_tts: TtsSettings): string { return "audio/wav" }
