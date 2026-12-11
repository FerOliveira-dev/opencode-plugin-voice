export interface AudioSegment {
  audio: Uint8Array
  seconds: number
}

export function encodeWav(pcm: Int16Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + pcm.length * 2)
  const view = new DataView(bytes.buffer)
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index))
  }
  write(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  write(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, "data")
  view.setUint32(40, pcm.length * 2, true)
  for (let index = 0; index < pcm.length; index++) view.setInt16(44 + index * 2, pcm[index]!, true)
  return bytes
}

// Prefer a quiet 200 ms window instead of cutting through a word at a fixed boundary.
export function segmentPcm(pcm: Int16Array, sampleRate: number): AudioSegment[] {
  const segments: AudioSegment[] = []
  const maximum = sampleRate * 50
  const windowSize = Math.max(1, Math.floor(sampleRate / 5))
  let start = 0
  while (start < pcm.length) {
    let end = Math.min(pcm.length, start + maximum)
    if (end < pcm.length) {
      const searchEnd = end
      let quietest = Number.POSITIVE_INFINITY
      for (let candidate = start + sampleRate * 40; candidate + windowSize <= searchEnd; candidate += windowSize) {
        let energy = 0
        for (let index = candidate; index < candidate + windowSize; index++) energy += pcm[index]! ** 2
        if (energy < quietest) {
          quietest = energy
          end = candidate + Math.floor(windowSize / 2)
        }
      }
    }
    const part = pcm.subarray(start, end)
    segments.push({ audio: encodeWav(part, sampleRate), seconds: part.length / sampleRate })
    start = end
  }
  return segments
}

export async function decodeSegments(blob: Blob): Promise<AudioSegment[]> {
  const context = new AudioContext({ sampleRate: 16000 })
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())
    const pcm = new Int16Array(Math.floor(decoded.duration * 16000))
    const ratio = decoded.sampleRate / 16000
    for (let index = 0; index < pcm.length; index++) {
      let mixed = 0
      for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
        mixed += decoded.getChannelData(channel)[Math.min(decoded.length - 1, Math.floor(index * ratio))] ?? 0
      }
      pcm[index] = Math.max(-32768, Math.min(32767, Math.round(mixed / decoded.numberOfChannels * 32767)))
    }
    return segmentPcm(pcm, 16000)
  } finally {
    await context.close().catch(() => undefined)
  }
}
