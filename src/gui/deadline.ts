export async function withDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  milliseconds: number,
  message: string,
  parent?: AbortSignal,
): Promise<T> {
  parent?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort(parent?.reason)
  parent?.addEventListener("abort", abort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error(message)), milliseconds)
  let interrupted: (() => void) | undefined
  try {
    const cancellation = new Promise<never>((_, reject) => {
      interrupted = () => reject(controller.signal.reason)
      controller.signal.addEventListener("abort", interrupted, { once: true })
    })
    // RPC transports and browser operations do not always settle after aborting.
    return await Promise.race([operation(controller.signal), cancellation])
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener("abort", abort)
    if (interrupted) controller.signal.removeEventListener("abort", interrupted)
  }
}
