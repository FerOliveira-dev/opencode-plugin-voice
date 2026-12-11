// Also checked at playback time: synthesis may have started before dictation.
let hold: { done: Promise<void>; release: () => void } | undefined

export function setPlaybackHold(held: boolean): void {
  if (held && !hold) {
    let release!: () => void
    const done = new Promise<void>((resolve) => { release = resolve })
    hold = { done, release }
  } else if (!held && hold) {
    const previous = hold
    hold = undefined
    previous.release()
  }
}

export function playbackHold(): Promise<void> | undefined {
  return hold?.done
}
