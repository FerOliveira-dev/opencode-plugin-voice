import assert from "node:assert/strict"
import { test } from "node:test"
import { LIBRA_STYLES, LIBRA_VOICES, LIBRA_LANGUAGES, normalizeSettings } from "../src/settings.ts"

test("Libra keeps valid styles and defaults stale or invalid settings to the factory style", () => {
  for (const libraStyle of LIBRA_STYLES) {
    assert.equal(normalizeSettings({ tts: { libraStyle } }).tts.libraStyle, libraStyle)
  }
  assert.equal(normalizeSettings({ tts: {} }).tts.libraStyle, "light and cheerful")
  assert.equal(normalizeSettings({ tts: { libraStyle: "unknown" } }).tts.libraStyle, "light and cheerful")
})

test("Libra preserves all voices and languages without changing the selected style", () => {
  for (const voice of LIBRA_VOICES) for (const libraLanguage of LIBRA_LANGUAGES) {
    const result = normalizeSettings({ tts: { voice, libraLanguage, libraStyle: "cheerful and upbeat", libraPace: "fast", libraSeed: 42, libraTemperature: 0.7, libraGap: 0 } }).tts
    assert.equal(result.voice, voice)
    assert.equal(result.libraLanguage, libraLanguage)
    assert.equal(result.libraPace, "fast")
    assert.equal(result.libraSeed, 42)
    assert.equal(result.libraTemperature, 0.7)
    assert.equal(result.libraGap, 0)
  }
})

test("Libra rejects invalid numeric settings and pace without style", () => {
  const result = normalizeSettings({ tts: { libraStyle: "", libraLanguage: "invalid", libraPace: "slow", libraSeed: 1.5, libraTemperature: Infinity, libraGap: -1 } }).tts
  assert.equal(result.libraLanguage, "pt")
  assert.equal(result.libraPace, "")
  assert.equal(result.libraSeed, 0)
  assert.equal(result.libraTemperature, 0.5)
  assert.equal(result.libraGap, 0.3)
  assert.equal(normalizeSettings({ tts: { libraStyle: "warm", libraPace: "medium" } }).tts.libraPace, "fast")
  assert.equal(normalizeSettings({ tts: { libraSampleText: "a".repeat(2001) } }).tts.libraSampleText.length, 2000)
})

test("factory defaults match the maintained voice profile", () => {
  const defaults = normalizeSettings(undefined)
  assert.equal(defaults.stt.provider, "whisper")
  assert.equal(defaults.tts.voice, "aliya")
  assert.equal(defaults.tts.volume, 90)
  assert.equal(defaults.tts.autoSpeak, true)
  assert.equal(defaults.tts.libraStyle, "light and cheerful")
  assert.equal(defaults.tts.libraPace, "fast")
  assert.equal(normalizeSettings({ stt: {}, tts: {} }).tts.libraPace, "fast")
  assert.equal(normalizeSettings({ tts: { libraStyle: "", libraPace: "slow" } }).tts.libraPace, "")
})

test("Plugin volume defaults to 90 and preserves zero without amplification", () => {
  assert.equal(normalizeSettings({ tts: {} }).tts.volume, 90)
  for (const volume of [0, 25, 50, 100]) assert.equal(normalizeSettings({ tts: { volume } }).tts.volume, volume)
  for (const volume of [-1, 101, NaN, Infinity, "50"]) assert.equal(normalizeSettings({ tts: { volume } }).tts.volume, 90)
})
