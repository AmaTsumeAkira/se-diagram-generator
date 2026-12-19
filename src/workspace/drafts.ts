import type { DiagramType } from '../types/diagram'

/** Per-tab working copies. SQL, code and incomplete input must never enter a project file. */
export interface DiagramDraft {
  base: string
  json: string
  original: string
  fields?: Record<string, string>
}
export interface EditorScope {
  id: string
  type: DiagramType
  base: string
  store: DraftStore
}
const prefix = 'se-editor-tab-v1:'
type Entry = { draft?: DiagramDraft; inputs?: Record<string, unknown> }

/** A separate key per sheet avoids reserializing the entire library when typing. */
export class DraftStore {
  private entries = new Map<string, Entry>()
  private listeners = new Set<() => void>()
  private failed = new Set<string>()
  private version = 0
  subscribe = (listen: () => void) => {
    this.listeners.add(listen)
    return () => { this.listeners.delete(listen) }
  }
  snapshot = () => this.version
  get hasFailures() { return !!this.failed.size }

  constructor() {
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (!key.startsWith(prefix)) continue
        const id = key.slice(prefix.length)
        try {
          const value = JSON.parse(sessionStorage.getItem(key) || '{}')
          if (!value || typeof value !== 'object' || Array.isArray(value) ||
            value.draft && (typeof value.draft.json !== 'string' || typeof value.draft.base !== 'string' ||
            typeof value.draft.original !== 'string')) throw Error('Invalid draft')
          this.entries.set(id, value)
        } catch { this.failed.add(id) }
      }
    } catch { /* The first write will report unavailable session storage. */ }
  }

  get(id: string) { return this.entries.get(id)?.draft }
  input(id: string, name: string) { return this.entries.get(id)?.inputs?.[name] }

  /** UI focus and chosen endpoints are not unpublished content. */
  hasInput(id: string) {
    const inputs = this.entries.get(id)?.inputs ?? {}
    const meaningful = (value: unknown): boolean => typeof value === 'string' ? !!value.trim() :
      !!value && typeof value === 'object' && Object.values(value).some(meaningful)
    return Object.entries(inputs).some(([key, value]) =>
      !['editing', 'er.center', 'er.modelReview', 'sequence.source', 'sequence.target'].includes(key) && meaningful(value))
  }

  private write(id: string, entry: Entry) {
    const previous = this.get(id)
    const failed = this.failed.has(id)
    const keep = !!entry.draft || !!Object.keys(entry.inputs ?? {}).length
    if (keep) this.entries.set(id, entry)
    else this.entries.delete(id)
    try {
      if (keep) sessionStorage.setItem(prefix + id, JSON.stringify(entry))
      else sessionStorage.removeItem(prefix + id)
      this.failed.delete(id)
    } catch {
      this.failed.add(id)
      // Never resurrect an obsolete working copy after a quota failure.
      try { sessionStorage.removeItem(prefix + id) } catch { /* memory only */ }
    }
    if (!!previous !== !!entry.draft || previous?.base !== entry.draft?.base || failed !== this.failed.has(id)) {
      this.version++
      for (const listen of this.listeners) listen()
    }
  }

  save(id: string, draft?: DiagramDraft) {
    if (!draft && !this.get(id)) return
    this.write(id, { ...this.entries.get(id), draft })
  }

  setInput(id: string, name: string, value: unknown) {
    const inputs = { ...this.entries.get(id)?.inputs }
    if (value === undefined) delete inputs[name]
    else inputs[name] = value
    this.write(id, { ...this.entries.get(id), inputs })
  }

  clear(id: string) { this.write(id, {}) }
}
