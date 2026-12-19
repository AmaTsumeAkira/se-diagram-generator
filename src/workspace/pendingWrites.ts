import type { Change } from './storage'
import { uid } from '../utils/uid'

const prefix = 'se-workspace-pending-'

function stores() {
  const available: Storage[] = []
  try { available.push(localStorage) } catch { /* privacy mode */ }
  try { available.push(sessionStorage) } catch { /* privacy mode */ }
  return available
}

/**
 * IndexedDB may abort an outstanding read/compare/write if the document closes.
 * Record the in-flight batches synchronously. Only applied document rows go here,
 * never a text input, SQL source, access key or editor setting.
 */
export function pendingWrites() {
  const key = prefix + uid()
  const pending = new Set<Change[]>()
  function flush() {
    const raw = pending.size ? JSON.stringify([...pending]) : ''
    let written = false
    for (const storage of stores()) {
      try {
        if (raw && !written) {
          storage.setItem(key, raw)
          written = true
        } else storage.removeItem(key)
      } catch { /* The primary database is still usable if a short-term backup does not fit. */ }
    }
  }
  return (batch: Change[]) => {
    pending.add(batch)
    flush()
    return () => {
      pending.delete(batch)
      flush()
    }
  }
}

export function readPending() {
  const records: { raw: string; remove: () => void }[] = []
  for (const storage of stores()) {
    try {
      for (const key of Object.keys(storage).filter(k => k.startsWith(prefix))) {
        const raw = storage.getItem(key)
        if (raw) records.push({ raw, remove: () => {
          // Another open tab may have appended a later revision during recovery.
          if (storage.getItem(key) === raw) storage.removeItem(key)
        } })
      }
    } catch { /* The storage API may be unavailable in private windows. */ }
  }
  return records
}
