export interface VoiceDraft {
  id: string
  sessionKey: string
  createdAt: number
  raw: Blob
  seconds: number
  texts: string[]
  inserted: boolean
  submitIntent?: boolean
  sendAttempted?: boolean
  promptID?: string
}

const DATABASE = "voice-recovery-v1"

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      reject(new Error("O armazenamento local não respondeu a tempo."))
    }, 4000)
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "id" })
    request.onsuccess = () => {
      clearTimeout(timer)
      if (expired) { request.result.close(); return }
      resolve(request.result)
    }
    request.onerror = () => { clearTimeout(timer); reject(request.error) }
    request.onblocked = () => {
      expired = true
      clearTimeout(timer)
      reject(new Error("O armazenamento de áudio está bloqueado por outra janela."))
    }
  })
}

function guardTransaction(transaction: IDBTransaction, reject: (error: Error) => void): void {
  const timer = setTimeout(() => {
    reject(new Error("O armazenamento local não respondeu a tempo."))
    try { transaction.abort() } catch { /* The transaction may have just finished. */ }
  }, 4000)
  const clear = () => clearTimeout(timer)
  transaction.addEventListener("complete", clear, { once: true })
  transaction.addEventListener("abort", clear, { once: true })
  transaction.addEventListener("error", clear, { once: true })
}

export async function saveDraft(draft: VoiceDraft): Promise<void> {
  const db = await database()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("drafts", "readwrite", { durability: "strict" })
      guardTransaction(transaction, reject)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error("Não foi possível salvar o áudio localmente."))
      transaction.onerror = () => reject(transaction.error)
      transaction.objectStore("drafts").put(draft)
    })
  } finally {
    db.close()
  }
}

export async function pendingDrafts(sessionKey: string): Promise<VoiceDraft[]> {
  const db = await database()
  try {
    const drafts = await new Promise<VoiceDraft[]>((resolve, reject) => {
      const transaction = db.transaction("drafts", "readonly")
      guardTransaction(transaction, reject)
      const request = transaction.objectStore("drafts").getAll()
      transaction.oncomplete = () => resolve(request.result as VoiceDraft[])
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
    return drafts.filter((draft) => draft.sessionKey === sessionKey && draft.raw.size > 0)
      .sort((left, right) => left.createdAt - right.createdAt)
  } finally {
    db.close()
  }
}

export async function deleteDraft(id: string): Promise<void> {
  const db = await database()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("drafts", "readwrite")
      guardTransaction(transaction, reject)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
      transaction.objectStore("drafts").delete(id)
    })
  } finally {
    db.close()
  }
}
