import type { TtsSettings } from "./settings"
import { synthesizePocket } from "./pocket"

/** Markdown removal that keeps line breaks, so headings and tables clean per line. */
function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " code block ")
    .replace(/~~~[\s\S]*?~~~/g, " code block ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/^\s*\|.*\|\s*$/gm, "")
    // Emoji and symbol glyphs are not spoken; Edge can also drop the stream on
    // some of them. Keep only real words and punctuation.
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/[\uFE0F\u200D]/g, "")
    .replace(/[✅✔✓☑→←↑↓•]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim()
}

/** Strips Markdown so the engine reads words instead of symbols. */
export function cleanForSpeech(text: string): string {
  return stripMarkdown(text)
    .replace(/\s*\n\s*/g, " ")
    .trim()
}

export function cleanForLibra(text: string): string {
  return cleanForSpeech(text
    .replace(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CONNECT|TRACE)\s+`?(https?:\/\/[^\s`]+|\/[^\s`]+)`?/g, (_match, method: string, path: string) => method + (/[.!?,;:]$/.test(path) ? path.slice(-1) : ""))
    .replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[^\n]*\n[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/!==|!=|<=|>=/g, (operator) => ({ "!==": " diferente de ", "!=": " diferente de ", "<=": " menor ou igual a ", ">=": " maior ou igual a " })[operator]!)
    .replace(/^\s*(?:[-*]\s*)?\*{0,2}Branch\*{0,2}:.*$/gmi, "")
    .replace(/\b(branch)\s+`?[^\s`,]*\/[^\s`,]+`?/gi, "$1")
    .replace(/`([^`]+)`/g, (_match, value: string) => /[{}();=]/.test(value) ? " " : /[/\\]|\.(?:php|tsx?|jsx?|py|json|wav|md|ya?ml|onnx)\b/i.test(value) ? "código" : value)
    .replace(/https?:\/\/[^\s<>`]+/g, "link")
    .replace(/["“]([^"”\n]*\/[^"”\n]*)["”]/g, "código")
    .replace(/(?<![\p{L}\p{N}_])(?:~\/|\/|\.\.?\/)[^\s<>`]+/gu, (value) => "código" + (/[.!?,;:]$/.test(value) ? value.slice(-1) : ""))
    .replace(/(?<![\p{L}\p{N}_])(?:[\w.@~-]+\/)+[\w.-]+\.(?:php|tsx?|jsx?|py|json|wav|md|ya?ml|onnx)(?::\d+)?/gu, "código")
    .replace(/\b[\w.-]+\.(?:php|tsx?|jsx?|py|json|wav|md|ya?ml|onnx)(?::\d+)?\b/gi, "código")
    .replace(/^\s*(?:Arquivo|File):\s*$/gmi, "")
    .replace(/(?<=[\p{L}\p{N}])_+(?=[\p{L}\p{N}])/gu, " ")
    .replace(/([^\s.!?:;])\s*\n+/g, "$1.\n"))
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
export function splitForSpeech(text: string, maxChars = 320): string[] {
  // Clean before splitting so headings, tables and bullets are removed while
  // their lines are still line starts; then split paragraphs on blank lines.
  const cleaned = stripMarkdown(text.replace(/\r\n/g, "\n"))
  const paragraphs = cleaned
    .split(/\n{2,}/)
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

  if (!chunks.length) {
    const fallback = cleanForSpeech(text)
    if (fallback) chunks.push(fallback)
  }
  return chunks
}
export async function synthesize(text: string, tts: TtsSettings, signal?: AbortSignal): Promise<Buffer> {
  return synthesizePocket([cleanForLibra(text)], signal, { engine: "libra", voice: tts.voice, style: tts.libraStyle, lang: tts.libraLanguage, pace: tts.libraPace, seed: tts.libraSeed, temperature: tts.libraTemperature, gap: tts.libraGap })
}

export async function streamSpeech(text: string, tts: TtsSettings, write: (chunk: Buffer) => void, signal?: AbortSignal): Promise<void> {
  await synthesizePocket([cleanForLibra(text)], signal, {
    engine: "libra", voice: tts.voice, style: tts.libraStyle, lang: tts.libraLanguage, pace: tts.libraPace, seed: tts.libraSeed, temperature: tts.libraTemperature, gap: tts.libraGap,
    onAudio: (pcm) => { const header = Buffer.alloc(4); header.writeUInt32LE(pcm.length); write(Buffer.concat([header, pcm])) },
  })
  write(Buffer.alloc(4))
}

export function ttsMimeType(_tts: TtsSettings): string { return "audio/wav" }
