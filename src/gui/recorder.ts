export interface RecordingResult {
  raw: Blob
  seconds: number
}

export class Recorder {
  private stream: MediaStream | null = null
  private object: MediaRecorder | null = null
  private analyser: AnalyserNode | null = null
  private context: AudioContext | null = null
  private chunks: Blob[] = []
  private stopped: Promise<void> = Promise.resolve()
  private startedAt = 0
  private stopping = false
  private mimeType = "audio/webm"

  get recording(): boolean {
    return this.object?.state === "recording"
  }

  async start(
    onLevel?: (level: number) => void,
    onCheckpoint?: (result: RecordingResult) => void,
    onInterrupted?: () => void,
  ): Promise<void> {
    if (this.recording) return
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone is not available in this window")
    this.stopping = false
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      this.context = new AudioContext({ sampleRate: 16000 })
      const source = this.context.createMediaStreamSource(this.stream)
      this.analyser = this.context.createAnalyser()
      this.analyser.fftSize = 512
      source.connect(this.analyser)
      this.object = new MediaRecorder(this.stream)
      this.mimeType = this.object.mimeType || "audio/webm"
      this.chunks = []
      this.object.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) {
          this.chunks.push(event.data)
          onCheckpoint?.(this.snapshot())
        }
      })
      this.stopped = new Promise<void>((resolve) => {
        this.object?.addEventListener("stop", () => {
          resolve()
          if (!this.stopping) onInterrupted?.()
        }, { once: true })
      })
      this.startedAt = performance.now()
      this.object.start(1000)
      const data = new Float32Array(this.analyser.fftSize)
      const loop = () => {
        if (!this.recording || !this.analyser) return
        this.analyser.getFloatTimeDomainData(data)
        let sum = 0
        for (const value of data) sum += value * value
        onLevel?.(Math.sqrt(sum / Math.max(1, data.length)))
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    } catch (error) {
      this.release()
      throw error
    }
  }

  snapshot(): RecordingResult {
    return {
      raw: new Blob(this.chunks, { type: this.mimeType }),
      seconds: (performance.now() - this.startedAt) / 1000,
    }
  }

  async stop(): Promise<RecordingResult> {
    this.stopping = true
    try {
      if (this.object) {
        if (this.object.state !== "inactive") this.object.stop()
        await withDeadline(() => this.stopped, 5000, "O microfone não finalizou a tempo. O áudio capturado foi mantido.")
      }
      return this.snapshot()
    } finally {
      this.release()
    }
  }

  async discard(): Promise<void> {
    try {
      await this.stop()
    } finally {
      this.release()
      this.chunks = []
    }
  }

  private release(): void {
    this.stream?.getTracks().forEach((track) => track.stop())
    void this.context?.close().catch(() => undefined)
    this.stream = null
    this.object = null
    this.analyser = null
    this.context = null
  }
}

export function toBase64(bytes: Uint8Array): string {
  let result = ""
  const slice = 0x8000
  for (let index = 0; index < bytes.length; index += slice) {
    result += String.fromCharCode(...bytes.subarray(index, index + slice))
  }
  return btoa(result)
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
import { withDeadline } from "./deadline"
