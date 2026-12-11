import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { whisperRuntime } from "./whisper-runtime.ts"

export interface SetupStatus {
  supported: boolean
  libraReady: boolean
  whisperReady: boolean
}

const LIBRA_FILES = [
  "libra-tts/.venv/bin/python",
  "libra-tts/source/libra_tts/api.py",
  "libra-tts/model/config.json",
  "libra-tts/model/tokenizer.json",
  "libra-tts/model/model.safetensors",
  "libra-tts/model/codec.safetensors",
  "libra-tts/model/frontend/en_lexicon.tsv",
  "libra-tts/model/frontend/en_acronyms.txt",
  "libra-tts/model/frontend/zh_rare_tokens.json",
]

function fileAvailable(path: string): boolean {
  try {
    const stat = statSync(path)
    return stat.isFile() && stat.size > 0
  }
  catch { return false }
}

export function setupSupported(platform: string, arch: string): boolean {
  return (platform === "darwin" && arch === "arm64") || (platform === "linux" && arch === "x64")
}

export function setupStatus(root = join(homedir(), ".local/share/opencode/voice-models")): SetupStatus {
  let executable = ""
  try { executable = whisperRuntime(join(root, "whisper-cpp")).executable } catch { /* Invalid runtimes are not ready. */ }
  return {
    supported: setupSupported(process.platform, process.arch),
    libraReady: LIBRA_FILES.every((path) => fileAvailable(join(root, path))),
    whisperReady: fileAvailable(executable) &&
      fileAvailable(join(root, "whisper-cpp/ggml-large-v3-turbo-q5_0.bin")),
  }
}
