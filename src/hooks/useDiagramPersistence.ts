import { useEffect, useRef, useState } from 'react'
import type { ConfigMap } from '../types/diagram'
import { configsToJson, jsonToConfigs, parseConfigPatch, serializeDiagram, TAB_KEYS } from '../utils/configSerialize'
import { uid } from '../utils/uid'

export const LS_KEY = 'diagram-editor-configs'
const CONFLICT_PREFIX = LS_KEY + '-conflict-'

export function listDiagramConflicts(): string[] {
  try {
    return Object.keys(localStorage).filter(key => key.startsWith(CONFLICT_PREFIX)).sort().reverse()
  } catch {
    return []
  }
}

export function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function safeSetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function loadSession(defaults: ConfigMap) {
  const raw = safeGetItem(LS_KEY)
  if (!raw) return { configs: defaults, unreadable: null }
  const restored = jsonToConfigs(raw)
  if (restored) return { configs: restored, unreadable: null }
  // Recover valid diagrams separately and preserve the original bytes before any write.
  const configs = { ...defaults }
  try {
    const flat = JSON.parse(raw)
    for (const key of TAB_KEYS) {
      const patch = parseConfigPatch(JSON.stringify({ [key]: flat?.[key] }))
      if (patch?.[key]) configs[key] = patch[key]
    }
  } catch { /* The original text remains available for recovery. */ }
  return { configs, unreadable: raw }
}

function same(a: ConfigMap[keyof ConfigMap], b: ConfigMap[keyof ConfigMap]) {
  return a === b || JSON.stringify(serializeDiagram(a)) === JSON.stringify(serializeDiagram(b))
}

/**
 * Compare each diagram with the version this tab last committed. Other tabs' changes
 * stay on disk, never becoming the baseline for stale content still shown here.
 */
export function mergeDiagramChanges(base: ConfigMap, local: ConfigMap, remote: ConfigMap) {
  const merged = { ...remote }
  const committed = { ...base }
  const conflicts: Partial<ConfigMap> = {}
  let dirty = false
  for (const key of TAB_KEYS) {
    if (same(local[key], base[key])) continue
    if (!same(remote[key], base[key]) && !same(remote[key], local[key])) {
      conflicts[key] = local[key]
      continue
    }
    merged[key] = committed[key] = local[key]
    dirty = true
  }
  return { merged, committed, conflicts, dirty }
}

export function useDiagramPersistence(session: ReturnType<typeof loadSession>, configs: ConfigMap, version: number) {
  const base = useRef(session.configs)
  const [conflictKey] = useState(() => CONFLICT_PREFIX + Date.now() + '-' + uid())
  const [issue, setIssue] = useState<'saveFailed' | 'saveConflict' | null>(null)
  useEffect(() => {
    if (!version) return
    let pending = true
    const save = () => {
      if (!pending) return
      try {
        const raw = localStorage.getItem(LS_KEY)
        const remote = !raw || raw === session.unreadable ? session.configs : jsonToConfigs(raw)
        if (!remote) throw new Error('Unreadable external update')
        const { merged, committed, conflicts, dirty } = mergeDiagramChanges(base.current, configs, remote)
        const conflict = Object.keys(conflicts).length > 0
        if (conflict) localStorage.setItem(conflictKey, configsToJson(conflicts))
        if (dirty) {
          if (raw && raw === session.unreadable) localStorage.setItem(LS_KEY + '-unreadable', raw)
          localStorage.setItem(LS_KEY, configsToJson(merged))
        }
        base.current = committed
        pending = false
        setIssue(conflict ? 'saveConflict' : null)
      } catch {
        setIssue('saveFailed')
      }
    }

    // Serialize normal writes across tabs. pagehide must flush synchronously, once.
    const timer = window.setTimeout(() => {
      if (navigator.locks) void navigator.locks.request(LS_KEY, save).catch(save)
      else save()
    }, 300)
    window.addEventListener('pagehide', save)
    return () => {
      pending = false
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [configs, version, session, conflictKey])

  return { issue, conflictKey }
}
