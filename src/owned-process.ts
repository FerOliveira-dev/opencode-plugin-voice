import { execFileSync, spawn, type SpawnOptionsWithoutStdio } from "node:child_process"
import { fileURLToPath } from "node:url"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function spawnOwned(command: string, args: string[], options: SpawnOptionsWithoutStdio) {
  if (!["darwin", "linux"].includes(process.platform)) return spawn(command, args, options)
  const owners: Array<[number, string]> = []
  let pid = process.pid
  for (let depth = 0; depth < 12 && pid > 1; depth++) {
    const started = execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8" }).trim()
    const executable = execFileSync("/bin/ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" }).trim()
    if (pid === process.pid || executable.includes("OpenCode.app/Contents/MacOS/") || (process.platform === "linux" && /(?:^|\/)opencode(?:-desktop)?$/i.test(executable))) owners.push([pid, started])
    pid = Number(execFileSync("/bin/ps", ["-p", String(pid), "-o", "ppid="], { encoding: "utf8" }).trim())
  }
  const script = fileURLToPath(new URL("../tools/local-setup/owned-process.py", import.meta.url))
  const managedPython = join(homedir(), ".local/share/opencode/voice-setup/bin/python3.12")
  const python = existsSync(managedPython) ? managedPython : "/usr/bin/python3"
  return spawn(python, [script, JSON.stringify(owners), command, ...args], options)
}
