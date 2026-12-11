import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export function whisperRuntime(root: string) {
  const manifest = join(root, "runtime.json")
  if (!existsSync(manifest)) return { executable: join(root, "bin/whisper-server"), transport: "unix" as const }
  const value = JSON.parse(readFileSync(manifest, "utf8"))
  if (!value || value.provider !== "openwhispr" || value.version !== "0.0.12" || value.transport !== "tcp" ||
      !["linux-x64-cuda", "darwin-arm64"].includes(value.platform) ||
      value.executable !== `runtimes/openwhispr-${value.version}-${value.platform}/whisper-server`) {
    throw new Error("Manifesto do runtime Whisper inválido. Execute o setup novamente.")
  }
  return { executable: join(root, value.executable), transport: "tcp" as const }
}
