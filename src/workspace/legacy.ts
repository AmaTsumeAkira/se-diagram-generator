import type { ConfigMap } from '../types/diagram'
import { jsonToConfigs, parseConfigPatch, TAB_KEYS } from '../utils/configSerialize'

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
