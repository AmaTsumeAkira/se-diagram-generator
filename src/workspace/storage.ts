import { LS_KEY, safeGetItem, safeSetItem } from './legacy'
import { configsToJson, parseConfigPatch, serializeDiagram, TAB_KEYS } from '../utils/configSerialize'
import { uid } from '../utils/uid'
import { readPending, pendingWrites } from './pendingWrites'
import { HOME, makeDrawing, uniqueName, type Drawing, type Library, type Project, type Selection } from './documents'

const DB_NAME = 'se-diagram-workspace'
const TABLE = 'records'
const SELECTION = DB_NAME + '-selection'
const FALLBACK = DB_NAME + '-fallback'
const CONFLICT = LS_KEY + '-conflict-'
type Item = Drawing | Project
export interface Change { from?: string; item: Item }
type Commit = { conflicts: Drawing[]; stale: boolean; conflictKey?: string }
export interface Repository {
  library: Library
  degraded?: boolean
  recovered?: string[]
  readOnly?: boolean
  unreadableBackup?: string
  unreadableDatabase?: string
  recoveryFailed?: boolean
  conflictKey?: string
  write: (changes: Change[]) => Promise<Commit>
}

function rows(library: Library): Item[] { return [...library.projects, ...library.drawings] }
export function changedRows(before: Library, after: Library) {
  const previous = new Map(rows(before).map(item => [item.id, item.revision]))
  const changes: Change[] = []
  for (const item of rows(after)) {
    const from = previous.get(item.id)
    if (from !== item.revision) changes.push({ from, item })
  }
  return changes
}

function decode(item: Item): Item {
  if (!item || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string' ||
    typeof item.revision !== 'string' || item.archived !== undefined && typeof item.archived !== 'boolean')
    throw Error('Invalid workspace data')
  if (!('projectId' in item)) return item
  if (typeof item.projectId !== 'string' || !item.projectId || !TAB_KEYS.includes(item.type) || !item.config ||
      typeof item.contentId !== 'string' || !Array.isArray(item.config.nodes) || !Array.isArray(item.config.edges) ||
      item.notation !== undefined && !['chen', 'entity', 'attribute', 'table'].includes(item.notation))
    throw Error('Invalid diagram')
  const parsed = parseConfigPatch(JSON.stringify({ [item.type]: serializeDiagram(item.config) }))?.[item.type]
  if (!parsed) throw Error('Invalid drawing')
  return { ...item, config: parsed }
}

function unpack(items: Item[]): Library {
  const projects: Project[] = []
  const drawings: Drawing[] = []
  for (const raw of items) {
    const item = decode(raw)
    if ('projectId' in item) drawings.push(item)
    else projects.push(item)
  }
  const library = { projects, drawings }
  checkLibrary(library)
  return library
}

/** Keep readable sheets available for export without repairing damaged records in place. */
function salvage(items: Item[], seed: Library): Library {
  const projects = new Map<string, Project>()
  const drawings: Drawing[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    try {
      const item = decode(raw)
      if (seen.has(item.id)) continue
      seen.add(item.id)
      if ('projectId' in item) drawings.push(item)
      else projects.set(item.id, item)
    } catch { /* Original bytes remain available for download. */ }
  }
  for (const { projectId } of drawings) {
    if (!projects.has(projectId)) projects.set(projectId, { ...seed.projects[0], id: projectId })
  }
  const list = [...projects.values()]
  if (!list.length) return seed
  if (!list.some(p => !p.archived)) list[0] = { ...list[0], archived: false }
  for (const project of list) {
    const present = new Set(drawings.filter(d => d.projectId === project.id && !d.archived).map(d => d.type))
    for (const { type, name } of seed.drawings) if (!present.has(type))
      drawings.push(makeDrawing(project.id, { type, name, config: { nodes: [], edges: [] } }))
  }
  return { projects: list, drawings }
}

function checkLibrary({ projects, drawings }: Library) {
  const ids = new Set(projects.map(p => p.id))
  if (new Set([...projects, ...drawings].map(item => item.id)).size !== projects.length + drawings.length ||
      drawings.some(d => !ids.has(d.projectId))) throw Error('Invalid drawing identity')
  if (!projects.some(p => !p.archived)) throw Error('No project')
  for (const project of projects) {
    const types = new Set(drawings.filter(d => d.projectId === project.id && !d.archived).map(d => d.type))
    if (!TAB_KEYS.every(t => types.has(t))) throw Error('Incomplete project')
  }
}

/** Check revisions while holding the same read/write transaction as the writes. */
export function mergeChange(change: Change, existing: Item | undefined, result: Commit) {
  if (existing?.revision === change.from || existing?.revision === change.item.revision) return true
  if ('projectId' in change.item) result.conflicts.push(change.item)
  else result.stale = true
  return false
}

function readFallback(seed: Library) {
  const raw = safeGetItem(FALLBACK)
  return raw ? unpack(JSON.parse(raw)) : seed
}

// A last drawing can only be removed if a replacement still exists on disk.
// Two tabs may have archived different siblings since their last read.
function checkArchive(current: Item[], writes: Item[]) {
  const next = new Map(current.map(item => [item.id, item]))
  for (const item of writes) next.set(item.id, item)
  const values = [...next.values()]
  checkLibrary({
    projects: values.filter((item): item is Project => !('projectId' in item)),
    drawings: values.filter((item): item is Drawing => 'projectId' in item),
  })
}

const refuseOverwrite = async (): Promise<never> => { throw Error('Unreadable workspace') }

function localRepository(seed: Library): Repository {
  let library: Library
  try { library = readFallback(seed) } catch {
    const raw = safeGetItem(FALLBACK) ?? ''
    let items
    try { items = JSON.parse(raw) } catch { /* Not recoverable as JSON. */ }
    return { library: Array.isArray(items) ? salvage(items, seed) : seed,
      unreadableBackup: raw, readOnly: true, write: refuseOverwrite }
  }
  return { library, degraded: true, write: async changes => {
    const save = () => {
      const current = new Map(rows(readFallback(library)).map(item => [item.id, item]))
      const result: Commit = { conflicts: [], stale: false }
      for (const change of changes) {
        if (mergeChange(change, current.get(change.item.id), result)) current.set(change.item.id, change.item)
      }
      checkArchive([...current.values()], [])
      localStorage.setItem(FALLBACK, JSON.stringify([...current.values()]))
      return result
    }
    return navigator.locks ? navigator.locks.request(FALLBACK, save) : save()
  } }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(TABLE, { keyPath: 'id' })
    request.onblocked = () => reject(Error('Workspace locked'))
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

/** Recover offline writes as separate projects. Never silently replace a newer
 * IndexedDB revision with a localStorage snapshot from a different tab. */
export function recoverProjects(library: Library, backup: Library) {
  const additions: Library = { projects: [], drawings: [] }
  const current = new Map(rows(library).map(item => [item.id, item]))
  for (const project of backup.projects) {
    const drawings = backup.drawings.filter(d => d.projectId === project.id)
    if ([project, ...drawings].every(item => current.get(item.id)?.revision === item.revision)) continue
    const id = current.has(project.id) ? uid() : project.id
    const name = uniqueName(project.name, [...library.projects, ...additions.projects])
    additions.projects.push({ ...project, id, name })
    for (const d of drawings) additions.drawings.push({ ...d, projectId: id, id: current.has(d.id) ? uid() : d.id })
  }
  return additions
}

function initDatabase(db: IDBDatabase, seed: Library): Promise<Omit<Repository, 'write'>> {
  return new Promise((resolve, reject) => {
    // Two first-time tabs must share one migration and the same revisions.
    const transaction = db.transaction(TABLE, 'readwrite')
    const table = transaction.objectStore(TABLE)
    const loading = table.getAll()
    let library: Library, recovered: string[] | undefined
    let snapshot: string | null
    let unreadableBackup: string | undefined, unreadableDatabase: string | undefined
    loading.onsuccess = () => {
      try {
        snapshot = safeGetItem(FALLBACK)
        let backup: Library | null = null
        if (snapshot) {
          try { backup = unpack(JSON.parse(snapshot)) } catch { unreadableBackup = snapshot }
        }
        if (loading.result.length) {
          try { library = unpack(loading.result) } catch {
            library = salvage(loading.result, seed)
            unreadableDatabase = JSON.stringify(loading.result)
            return
          }
          if (backup) {
            const extra = recoverProjects(library, backup)
            for (const item of rows(extra)) table.add(item)
            library.projects.push(...extra.projects)
            library.drawings.push(...extra.drawings)
            recovered = extra.projects.map(p => p.name)
          }
        } else {
          library = backup ?? seed
          for (const item of rows(library)) table.add(item)
        }
      } catch (error) { transaction.abort(); reject(error) }
    }
    transaction.oncomplete = () => {
      // Never remove the fallback before the database transaction commits.
      if (snapshot && !unreadableBackup && !unreadableDatabase && safeGetItem(FALLBACK) === snapshot) {
        try { localStorage.removeItem(FALLBACK) } catch { /* keep the backup */ }
      }
      resolve({ library, recovered, unreadableBackup, unreadableDatabase, readOnly: !!unreadableDatabase })
    }
    transaction.onabort = () => reject(transaction.error ?? Error('Workspace not available'))
  })
}

function writeRows(db: IDBDatabase, changes: Change[]): Promise<Commit> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TABLE, 'readwrite')
    const table = tx.objectStore(TABLE)
    const result: Commit = { conflicts: [], stale: false }
    if (changes.some(c => c.item.archived)) {
      const read = table.getAll()
      read.onsuccess = () => {
        const existing = new Map(read.result.map((item: Item) => [item.id, item] as const))
        const accepted = changes.filter(c => mergeChange(c, existing.get(c.item.id), result))
        try {
          checkArchive(read.result, accepted.map(c => c.item))
          for (const change of accepted) table.put(change.item)
        } catch { tx.abort() }
      }
    } else {
      for (const change of changes) {
        const read = table.get(change.item.id)
        read.onsuccess = () => {
          if (mergeChange(change, read.result, result)) table.put(change.item)
        }
      }
    }
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error ?? Error('Save aborted'))
  })
}

async function openRepository(seed: Library): Promise<Repository> {
  let db: IDBDatabase
  try { db = await openDatabase() } catch { return localRepository(seed) }
  try {
    const initial = await initDatabase(db, seed)
    if (initial.readOnly) {
      db.close()
      return { ...initial, write: refuseOverwrite }
    }
    return { ...initial, write: changes => writeRows(db, changes) }
  } catch {
    db.close()
    // Some private modes allow opening IDB but reject the first transaction.
    return localRepository(seed)
  }
}

/** Only replay a batch against its exact parent revision, never over another tab's change. */
export async function openWorkspace(seed: Library): Promise<Repository> {
  const repository = await openRepository(seed)
  if (repository.readOnly) return repository
  for (const record of readPending()) {
    try {
      const batches: Change[][] = JSON.parse(record.raw)
      if (!Array.isArray(batches)) throw Error('Invalid pending writes')
      for (const batch of batches) {
        const current = new Map(rows(repository.library).map(item => [item.id, item]))
        const changes = batch.filter(({ item }) => current.get(item.id)?.revision !== item.revision)
        if (!changes.length) continue
        const proposed = new Map(current)
        for (const change of changes) proposed.set(change.item.id, change.item)
        // Validate both document structure and project completeness before replaying.
        unpack([...proposed.values()])
        const result = await repository.write(changes)
        if (result.stale) throw Error('Project changed')
        for (const drawing of result.conflicts) repository.conflictKey = conflictCopy(drawing)
        for (const { item } of changes) {
          if (!('projectId' in item) || !result.conflicts.includes(item)) current.set(item.id, item)
        }
        repository.library = unpack([...current.values()])
        mirrorLegacy(changes, result.conflicts, repository.library)
      }
      record.remove()
    } catch { repository.recoveryFailed = true }
  }
  return { ...repository, write: orderedWriter(repository) }
}

/** An interrupted change must be retried before any edit that depends on it.
 * Otherwise its successor sees a missing parent and becomes a false conflict. */
function orderedWriter(repository: Repository): Repository['write'] {
  const track = pendingWrites()
  const retry: { changes: Change[]; done: () => void }[] = []
  let tail = Promise.resolve()
  let conflictKey = repository.conflictKey
  let stale = false
  return changes => {
    const done = track(changes)
    const job = tail.then(async () => {
      retry.push({ changes, done })
      let result: Commit
      do {
        const first = retry[0]
        result = await repository.write(first.changes)
        mirrorLegacy(first.changes, result.conflicts, repository.library)
        for (const drawing of result.conflicts) conflictKey = conflictCopy(drawing)
        stale ||= result.stale
        first.done()
        retry.shift()
      } while (retry.length)
      return { ...result, stale, conflictKey }
    })
    tail = job.then(() => undefined, () => undefined)
    return job
  }
}

/** The selection is not part of any saved drawing. Two tabs may edit different sheets. */
export function readSelection(library: Library): Selection {
  const fallback = library.projects.find(p => !p.archived && p.id === HOME) ?? library.projects.find(p => !p.archived)!
  try {
    const saved = JSON.parse(sessionStorage.getItem(SELECTION) || safeGetItem(SELECTION) || '{}')
    const project = library.projects.find(p => p.id === saved?.projectId && !p.archived) ?? fallback
    const recent = Array.isArray(saved?.recent) ? saved.recent.filter((id: unknown) => typeof id === 'string') : []
    return { projectId: project.id, recent }
  } catch { return { projectId: fallback.id, recent: [] } }
}

export function writeSelection(selection: Selection) {
  const json = JSON.stringify(selection)
  try { sessionStorage.setItem(SELECTION, json) } catch { /* keep in memory */ }
  safeSetItem(SELECTION, json)
}

/** Compatibility mirror for the original nine drawings. Extra projects never overwrite it. */
export function mirrorLegacy(changes: Change[], conflicts: Drawing[], fallback: Library) {
  const updated = changes.flatMap(({ item }) => 'projectId' in item &&
    item.id === HOME + '-' + item.type && !conflicts.includes(item) ? [item] : [])
  if (!updated.length) return
  const legacy = safeGetItem(LS_KEY)
  const flat = legacy && parseConfigPatch(legacy)
  if (legacy && !flat && !safeSetItem(LS_KEY + '-unreadable', legacy)) return
  const configs = Object.fromEntries(fallback.drawings.filter(d => d.id === HOME + '-' + d.type).map(d => [d.type, d.config]))
  safeSetItem(LS_KEY, configsToJson({ ...configs, ...(flat || {}), ...Object.fromEntries(updated.map(d => [d.type, d.config])) }))
}

export function conflictCopy(drawing: Drawing) {
  const key = CONFLICT + tabCopy + '-' + drawing.id
  const json = configsToJson({ [drawing.type]: drawing.config })
  if (!safeSetItem(key, json)) throw Error('Could not save conflict copy')
  return key
}

const tabCopy = uid()
