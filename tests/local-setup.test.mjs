import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { setupStatus, setupSupported } from "../src/local-setup.ts"

const REQUIRED = [
  "libra-tts/.venv/bin/python",
  "libra-tts/source/libra_tts/api.py",
  "libra-tts/model/config.json",
  "libra-tts/model/tokenizer.json",
  "libra-tts/model/model.safetensors",
  "libra-tts/model/codec.safetensors",
  "libra-tts/model/frontend/en_lexicon.tsv",
  "libra-tts/model/frontend/en_acronyms.txt",
  "libra-tts/model/frontend/zh_rare_tokens.json",
  "whisper-cpp/bin/whisper-server",
  "whisper-cpp/ggml-large-v3-turbo-q5_0.bin",
]

test("supported platforms are restricted to Apple Silicon and Linux NVIDIA architectures", () => {
  assert.equal(setupSupported("darwin", "arm64"), true)
  assert.equal(setupSupported("linux", "x64"), true)
  assert.equal(setupSupported("linux", "arm64"), false)
  assert.equal(setupSupported("darwin", "x64"), false)
  assert.equal(setupSupported("win32", "x64"), false)
  assert.equal(setupSupported("linux", "ia32"), false)
})

test("setup status only marks models ready when every required local file is non-empty", () => {
  const root = mkdtempSync(join(tmpdir(), "voice-setup-status-"))
  try {
    assert.equal(setupStatus(root).libraReady, false)
    assert.equal(setupStatus(root).whisperReady, false)
    for (const relative of REQUIRED) {
      const file = join(root, relative)
      mkdirSync(join(file, ".."), { recursive: true })
      writeFileSync(file, "ready")
    }
    assert.equal(setupStatus(root).libraReady, true)
    assert.equal(setupStatus(root).whisperReady, true)
    writeFileSync(join(root, "libra-tts/model/frontend/zh_rare_tokens.json"), "")
    assert.equal(setupStatus(root).libraReady, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("voice-setup help explains the explicit all-model setup command", () => {
  const result = spawnSync(process.execPath, ["tools/voice-setup-cli/bin/voice-setup.js", "--help"], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /\.\/setup/)
  assert.match(result.stdout, /both voice models/)
})

test("root setup help documents the one-command bootstrap", () => {
  const result = spawnSync("sh", ["./setup.sh", "--help"], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /opencode plugin add/)
  assert.match(result.stdout, /setup\.sh/)
  assert.match(result.stdout, /--bootstrap-only/)
})

test("OpenCode package ships its setup files without a Git preparation build script", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  assert.ok(packageJson.files.includes("setup.sh"))
  assert.ok(packageJson.files.includes("tools/voice-setup-cli/install.py"))
  assert.equal(packageJson.scripts.build, undefined)
  assert.equal(typeof packageJson.scripts["build:dist"], "string")
})

for (const cleanupFails of [false, true]) {
  test(`bootstrap installs a pinned revision and handles cleanup failure: ${cleanupFails}`, () => {
    const root = mkdtempSync(join(tmpdir(), "voice-bootstrap-"))
    try {
      const bin = join(root, "bin")
      const cache = join(root, "cache with spaces")
      mkdirSync(bin)
      const log = join(root, "calls")
      writeFileSync(join(bin, "opencode"), `#!/bin/sh
printf '%s %s' "$1" "$2" >> "$MOCK_LOG"
if [ -n "$3" ]; then printf ' %s' "$3" >> "$MOCK_LOG"; fi
printf '\\n' >> "$MOCK_LOG"
case "$1 $2" in
  'plugin add') exit 0 ;;
  'plugin remove')
    if ${cleanupFails ? '[ "$3" = "github:FerOliveira-dev/opencode-to-speech" ]' : 'false'}; then exit 1; fi
    exit 0 ;;
  'debug paths') printf 'cache       %s\\n' "$MOCK_CACHE" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 })
      writeFileSync(join(bin, "git"), `#!/bin/sh
printf 'git %s %s %s\\n' "$1" "$2" "$3" >> "$MOCK_LOG"
[ "$1 $2 $3" = "ls-remote https://github.com/FerOliveira-dev/opencode-to-speech.git refs/heads/main" ] || exit 2
printf '%s\\trefs/heads/main\\n' "$MOCK_REVISION"
`, { mode: 0o755 })
      const revision = "0123456789abcdef0123456789abcdef01234567"
      const pinned = `github:FerOliveira-dev/opencode-to-speech#${revision}`
      let newest
      for (const [bucket, time, spec] of [
        ["old-floating", 100, "github:FerOliveira-dev/opencode-to-speech"],
        ["old-pinned", 150, "github:FerOliveira-dev/opencode-to-speech#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
        ["old-pinned-sha256", 175, `github:FerOliveira-dev/opencode-to-speech#${"b".repeat(64)}`],
        ["new-pinned", 200, pinned],
        ["other-repository", 300, "github:other/opencode-to-speech#bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
        ["legacy-floating", 350, "github:FerOliveira-dev/opencode-plugin-voice"],
        ["legacy-pinned", 400, `github:FerOliveira-dev/opencode-plugin-voice#${"c".repeat(40)}`],
      ]) {
        const install = join(cache, "npm", bucket, "123")
        const packageName = bucket.startsWith("legacy-") ? "opencode-plugin-voice" : "opencode-to-speech"
        const pkg = join(install, "node_modules", packageName)
        mkdirSync(join(pkg, "tools/voice-setup-cli"), { recursive: true })
        writeFileSync(join(install, "package.json"), JSON.stringify({ dependencies: { [packageName]: spec } }))
        utimesSync(join(install, "package.json"), time, time)
        writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: packageName }))
        writeFileSync(join(pkg, "tools/voice-setup-cli/install.py"), "# fixture")
        writeFileSync(join(pkg, "setup.sh"), '#!/bin/sh\nprintf "HANDOFF %s %s\\n" "$0" "$1"\n')
        if (bucket === "new-pinned") newest = pkg
      }
      const result = spawnSync("sh", ["-s", "--", "--bootstrap-only"], {
        input: readFileSync(new URL("../setup.sh", import.meta.url)),
        encoding: "utf8",
        cwd: root,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MOCK_CACHE: cache, MOCK_LOG: log, MOCK_REVISION: revision },
      })
      const calls = readFileSync(log, "utf8").trim().split("\n")
      assert.equal(calls[0], "git ls-remote https://github.com/FerOliveira-dev/opencode-to-speech.git refs/heads/main")
      assert.equal(calls[1], `plugin add ${pinned}`)
      assert.equal(calls[2], "debug paths")
      assert.equal(calls[3], "plugin remove github:FerOliveira-dev/opencode-to-speech")
      if (cleanupFails) {
        assert.equal(calls.length, 4)
        assert.notEqual(result.status, 0)
        assert.doesNotMatch(result.stdout, /HANDOFF/)
      } else {
        assert.deepEqual(calls.slice(4).sort(), [
          "plugin remove github:FerOliveira-dev/opencode-to-speech#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          `plugin remove github:FerOliveira-dev/opencode-to-speech#${"b".repeat(64)}`,
          "plugin remove github:FerOliveira-dev/opencode-plugin-voice",
          `plugin remove github:FerOliveira-dev/opencode-plugin-voice#${"c".repeat(40)}`,
        ].sort())
        assert.equal(calls.length, 8)
        assert.equal(result.status, 0, result.stderr)
        assert.ok(result.stdout.includes(`HANDOFF ${newest}/setup.sh --installed-bootstrap-only`), result.stdout)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}
