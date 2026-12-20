import type { ERState } from './erEditor'
import type { AttributeOffset, ShapeViews, SqlOrigin } from '../types/diagram'
import { safeGetItem, safeSetItem } from '../workspace/legacy'

const key = 'diagram-er-personal-v1'
type Entry = { key: string; label: string }
interface SavedPose {
  key: string
  views?: ShapeViews
  offset?: AttributeOffset
  fields?: [string, AttributeOffset][]
}
interface Preferences {
  enabled: boolean
  names: Entry[]
  layout?: { signature: string; positions: SavedPose[] }
}
const empty = (): Preferences => ({ enabled: false, names: [] })

export function readPreferences(): Preferences {
  try {
    const value = JSON.parse(safeGetItem(key) ?? 'null')
    if (
      !value ||
      typeof value.enabled !== 'boolean' ||
      !Array.isArray(value.names) ||
      value.names.length > 180 ||
      value.names.some(
        (e: Entry) => typeof e?.key !== 'string' || typeof e.label !== 'string' || e.label.length > 60
      )
    )
      return empty()
    const validOffset = (p?: AttributeOffset) =>
      !p || [p.x, p.y].every(n => Number.isFinite(n) && Math.abs(n) <= 1e6)
    if (
      value.layout &&
      (!Array.isArray(value.layout.positions) ||
        value.layout.positions.length > 500 ||
        value.layout.positions.some(
          (p: SavedPose) =>
            !p ||
            typeof p !== 'object' ||
            !validOffset(p.offset) ||
            (p.fields &&
              (!Array.isArray(p.fields) ||
                p.fields.some(([name, pt]) => typeof name !== 'string' || !validOffset(pt)))) ||
            (p.views &&
              Object.values(p.views).some(
                v =>
                  !v ||
                  ((v.x !== undefined || v.y !== undefined) &&
                    ![v.x, v.y].every(q => typeof q === 'number' && Number.isFinite(q) && Math.abs(q) <= 1e6))
              ))
        ))
    )
      return empty()
    return value
  } catch {
    return empty()
  }
}
export function savePreferences(next: Preferences) {
  return safeSetItem(key, JSON.stringify(next))
}
export function clearPreferences() {
  return savePreferences(empty())
}

// A preference is scoped to a physical foreign key (including schema), never
// to a bare word such as user_id that can mean different actions elsewhere.
function role(o?: SqlOrigin) {
  return o && JSON.stringify([o.table, o.columns, o.parent, o.referenced])
}
const signature = (s: ERState) =>
  JSON.stringify([
    s.entities.map(n => [n.sqlOrigin?.table, n.fields?.map(f => f.name)]).sort(),
    s.relationships.map(r => role(r.sqlOrigin)).sort(),
  ])
const eligible = (s: ERState) =>
  s.entities.length > 0 &&
  s.entities.length + s.relationships.length <= 500 &&
  s.entities.every(n => n.sqlOrigin) &&
  s.relationships.every(r => r.sqlOrigin)

export function learnChanges(previous: ERState, next: ERState, geometry: boolean) {
  const prefs = readPreferences()
  if (!prefs.enabled) return
  if (geometry && eligible(next)) {
    prefs.layout = {
      signature: signature(next),
      positions: [
        ...next.entities.map(e => ({
          key: 't' + e.sqlOrigin!.table,
          views: e.views,
          offset: e.attributeOffset,
          fields: e.fields?.flatMap(f =>
            f.attributeOffset ? [[f.name, f.attributeOffset] as [string, AttributeOffset]] : []
          ),
        })),
        ...next.relationships.map(r => ({
          key: 'r' + role(r.sqlOrigin),
          views: r.views,
          offset: r.attributeOffset,
        })),
      ],
    }
  }
  const byKey = new Map(previous.relationships.map(r => [role(r.sqlOrigin), r.label]))
  const names = new Map(prefs.names.map(v => [v.key, v.label]))
  for (const r of next.relationships) {
    const k = role(r.sqlOrigin),
      label = r.label.trim()
    if (!k || !byKey.has(k) || label === byKey.get(k) || !label || label.length > 60) continue
    names.delete(k)
    if (label !== r.sqlOrigin?.original) names.set(k, label)
  }
  prefs.names = [...names].slice(-180).map(([key, label]) => ({ key, label }))
  savePreferences(prefs)
}

export function personalized(state: ERState) {
  const prefs = readPreferences()
  if (!prefs.enabled) return state
  const names = new Map(prefs.names.map(e => [e.key, e.label]))
  const layout = eligible(state) && prefs.layout?.signature === signature(state) ? prefs.layout : undefined
  const positions = new Map(layout?.positions.map(e => [e.key, e]))
  return {
    entities: state.entities.map(e => {
      const pose = positions.get('t' + e.sqlOrigin?.table)
      if (!pose) return e
      const offsets = new Map(pose.fields)
      return {
        ...e,
        views: pose.views,
        attributeOffset: pose.offset,
        fields: e.fields?.map(f => ({ ...f, attributeOffset: offsets.get(f.name) })),
      }
    }),
    relationships: state.relationships.map(r => {
      const id = role(r.sqlOrigin)
      const pose = positions.get('r' + id)
      return {
        ...r,
        label: id ? (names.get(id) ?? r.label) : r.label,
        views: pose?.views ?? r.views,
        attributeOffset: pose?.offset ?? r.attributeOffset,
      }
    }),
  }
}
