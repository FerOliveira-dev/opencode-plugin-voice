export class PcmFrames {
  private bytes = new Uint8Array(0)
  private ended = false
  private total = 0

  push(part: Uint8Array): Int16Array[] {
    if (this.ended) throw new Error("Áudio recebido após o fim do stream.")
    const joined = new Uint8Array(this.bytes.length + part.length)
    joined.set(this.bytes)
    joined.set(part, this.bytes.length)
    this.bytes = joined
    const frames: Int16Array[] = []
    while (this.bytes.length >= 4) {
      const view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength)
      const size = view.getUint32(0, true)
      if (size % 2 || size > 128 * 1024 * 1024 || this.total + size > 128 * 1024 * 1024) throw new Error("Stream de áudio inválido ou acima do limite.")
      if (this.bytes.length < size + 4) break
      this.bytes = this.bytes.slice(size + 4)
      if (!size) {
        if (!this.total || this.bytes.length) throw new Error("Fim de stream inválido.")
        this.ended = true
        break
      }
      const samples = new Int16Array(size / 2)
      for (let index = 0; index < samples.length; index++) samples[index] = view.getInt16(4 + index * 2, true)
      frames.push(samples)
      this.total += size
    }
    return frames
  }

  finish(): void {
    if (!this.ended || this.bytes.length) throw new Error("O stream de áudio terminou incompleto.")
  }
}
