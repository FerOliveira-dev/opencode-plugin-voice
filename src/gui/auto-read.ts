interface Session {
  key: string
  id: string
  serverID: string
}

export interface CompletedText {
  sessionID: string
  assistantMessageID: string
  ordinal: number
  text: string
}

interface AutoReadOptions {
  sessions: () => readonly Session[]
  enabled: () => boolean
  enqueue: (session: Session, text: CompletedText) => boolean
  onError: (error: unknown) => void
}

export function createAutoRead(options: AutoReadOptions) {
  const seen = new Set<string>()
  let disposed = false
  return {
    dispose() { disposed = true },
    textEnded(serverID: string, text: CompletedText): void {
      if (disposed || !options.enabled() || !text.text.trim()) return
      const session = options.sessions().find((item) => item.serverID === serverID && item.id === text.sessionID)
      if (!session) return
      const key = `${session.key}|${text.assistantMessageID}:text:${text.ordinal}`
      if (seen.has(key)) return
      try {
        options.enqueue(session, text)
        seen.add(key)
        if (seen.size > 2000) seen.delete(seen.values().next().value!)
      } catch (error) { options.onError(error) }
    },
  }
}

interface CompletionData {
  on(type: "session.text.ended", handler: (event: { data: CompletedText }) => void): () => void
}

export function subscribeAutoRead(data: CompletionData, serverID: string, autoRead: ReturnType<typeof createAutoRead>): () => void {
  return data.on("session.text.ended", (event) => autoRead.textEnded(serverID, event.data))
}

export function subscribeOpenServers(
  sessions: readonly { server: { id: string; data: CompletionData } }[],
  autoRead: ReturnType<typeof createAutoRead>,
  onCleanup: (remove: () => void) => void,
): void {
  const servers = new Map(sessions.map(({ server }) => [server.id, server.data]))
  for (const [id, data] of servers) {
    onCleanup(subscribeAutoRead(data, id, autoRead))
  }
}
