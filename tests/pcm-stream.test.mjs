import assert from "node:assert/strict"
import { test } from "node:test"
import { PcmFrames } from "../src/gui/pcm-stream.ts"

function frame(samples) {
  const bytes = Buffer.alloc(4 + samples.length * 2)
  bytes.writeUInt32LE(samples.length * 2)
  samples.forEach((sample, index) => bytes.writeInt16LE(sample, 4 + index * 2))
  return bytes
}

test("PCM framing preserves every sample across arbitrary network boundaries", () => {
  const parser = new PcmFrames()
  const input = Buffer.concat([frame([-32768, 0, 32767]), frame([42, -42]), Buffer.alloc(4)])
  const samples = []
  for (const byte of input) samples.push(...parser.push(Uint8Array.of(byte)).flatMap((part) => [...part]))
  parser.finish()
  assert.deepEqual(samples, [-32768, 0, 32767, 42, -42])
})

test("PCM requires a complete terminator and rejects invalid lengths or extra data", () => {
  const parser = new PcmFrames()
  parser.push(frame([1]))
  assert.throws(() => parser.finish(), /incompleto/)
  parser.push(Buffer.alloc(4))
  parser.finish()
  assert.throws(() => parser.push(frame([2])), /após o fim/)
  const invalid = Buffer.alloc(4)
  invalid.writeUInt32LE(3)
  assert.throws(() => new PcmFrames().push(invalid), /inválido/)
  assert.throws(() => new PcmFrames().push(Buffer.alloc(4)), /inválido/)
})
