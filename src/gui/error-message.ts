export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const value = error as { message?: unknown; data?: { message?: unknown } }
    if (typeof value.data?.message === "string") return value.data.message
    if (typeof value.message === "string") return value.message
  }
  return "Falha na transcrição. Verifique Settings → Voice."
}
