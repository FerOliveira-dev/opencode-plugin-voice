import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"

const source = await readFile(new URL("../src/gui.tsx", import.meta.url), "utf8")

test("auto toggle uses the native header slot and remappable shortcut", () => {
  assert.match(source, /id: "toggle-autospeak",[\s\S]*?bind: readSettings\(\)\.tts\.autoSpeakShortcut/)
  assert.match(source, /at: "session.header"/)
  assert.match(source, /pressed=\{readSettings\(\)\.tts\.autoSpeak\}/)
  assert.match(source, /<ctx\.ui\.IconButton\s+icon="outline-audio"/)
  assert.doesNotMatch(source, /🔊|🔇|Auto ligado|Auto desligado/)
  assert.equal((source.match(/void toggleAutoSpeak\(\)/g) ?? []).length, 2)
})

test("disabling automatic reading cancels automatic entries only", () => {
  assert.match(source, /if \(!readSettings\(\)\.tts\.autoSpeak\) cancelReadings\(\(entry\) => entry\.automatic\)/)
  assert.match(source, /tts: \{ \.\.\.next\.tts, autoSpeak \}/)
})
