import type { DiagramConfig, ERNotation, SqlOrigin } from '../types/diagram'
import { parseDiagram } from './configSerialize'
import { configToERState, erToJson, type ERState } from './erEditor'
import { applyInferredRelationships, inferRelationships, type InferredRelationship } from './sqlInference'
import { sqlWithReview } from './sqlLabelReview'
import type { SqlParseResult } from './sqlParser'
import type { RolePredictor } from './sqlRoleModel'
import { erScene } from './erScene'
import { pinBoxes } from './canvasGeometry'
import { moveAttribute } from './erAttributeMove'

export type UpdateOptions = { positions: boolean; names: boolean; accepted: boolean; manual: boolean }
export const defaultOptions: UpdateOptions = { positions: true, names: true, accepted: true, manual: true }
export interface Changes {
  added: string[]
  removed: string[]
  fields: string[]
  links: string[]
  dropped: string[]
  updated: string[]
}
export interface SqlUpdateSource {
  current: ERState
  input: SqlParseResult
  predictor?: RolePredictor
  mode: ERNotation
  rendered?: DiagramConfig
}

type Entity = ERState['entities'][number]
type Relation = ERState['relationships'][number]
const originKey = (o: SqlOrigin) => JSON.stringify([o.table, o.columns, o.parent, o.referenced])
const nameOf = (e: Entity) => e.sqlOrigin?.table ?? e.label
const relationKey = (r: Relation) =>
  r.sqlOrigin ? originKey(r.sqlOrigin) : JSON.stringify([r.id, r.source, r.target])

/** Reject stale inferred keys if the updated SQL no longer yields the same
 * eligible child column, physical parent and referenced primary key. */
export function eligiblePriorLinks(input: SqlParseResult, state: ERState, candidates: InferredRelationship[]) {
  const physical = new Map(input.tables.map(t => [t.name, t.qualifiedName ?? t.name]))
  const keys = new Set(state.relationships.flatMap(r => (r.sqlOrigin?.accepted ? [originKey(r.sqlOrigin)] : [])))
  return candidates
    .filter(c =>
      keys.has(JSON.stringify([physical.get(c.childTable), [c.column], physical.get(c.parentTable), [c.refColumn]]))
    )
    .map(c => c.id)
}

function preserveLabel(old: Entity | Relation, fresh: Entity | Relation, keep: boolean) {
  return keep && (!old.sqlOrigin || old.label !== old.sqlOrigin.original) ? old.label : fresh.label
}

function allocate(ids: Set<string>, id: string) {
  let candidate = id,
    i = 1
  while (ids.has(candidate)) candidate = id + '_' + ++i
  ids.add(candidate)
  return candidate
}

function diff(old: ERState, next: ERState): Changes {
  const changes: Changes = { added: [], removed: [], fields: [], links: [], dropped: [], updated: [] }
  const prior = new Map(old.entities.map(e => [e.id, e]))
  const after = new Map(next.entities.map(e => [e.id, e]))
  for (const entity of old.entities) if (!after.has(entity.id)) changes.removed.push(nameOf(entity))
  for (const entity of next.entities) {
    const prev = prior.get(entity.id)
    const table = nameOf(entity)
    if (!prev) {
      changes.added.push(table)
      continue
    }
    const oldFields = new Map(prev.fields?.map(f => [f.name, f]))
    for (const f of entity.fields ?? []) {
      const a = oldFields.get(f.name)
      if (!a) changes.fields.push('+ ' + table + '.' + f.name)
      else if (f.type !== a.type || !!f.fk !== !!a.fk || !!f.pk !== !!a.pk || f.comment !== a.comment)
        changes.fields.push(
          '~ ' + table + '.' + f.name + (f.type !== a.type ? '  ' + (a.type || '—') + ' → ' + (f.type || '—') : '')
        )
      oldFields.delete(f.name)
    }
    for (const name of oldFields.keys()) changes.fields.push('− ' + table + '.' + name)
    if (prev.label !== entity.label) changes.updated.push(table + ' · ' + prev.label + ' → ' + entity.label)
  }
  const describe = (r: Relation) =>
    r.sqlOrigin
      ? r.sqlOrigin.table + '.' + r.sqlOrigin.columns?.join(',') + ' → ' + r.sqlOrigin.parent + ' · ' + r.label
      : r.source + ' → ' + r.target + ' · ' + r.label
  const links = new Map(old.relationships.map(r => [r.diamondId ?? r.id, r]))
  for (const rel of next.relationships) {
    const key = rel.diamondId ?? rel.id,
      prev = links.get(key)
    if (!prev) changes.links.push(describe(rel))
    else if (prev.label !== rel.label || prev.sourceCard !== rel.sourceCard || prev.targetCard !== rel.targetCard)
      changes.updated.push(describe(rel) + ' (' + rel.sourceCard + ' ∶ ' + rel.targetCard + ')')
    links.delete(key)
  }
  for (const rel of links.values()) changes.dropped.push(describe(rel))
  return changes
}

function rememberPlacements(state: ERState, mode: ERNotation, rendered?: DiagramConfig) {
  const config = parseDiagram(erToJson(state))
  const scene = erScene(rendered ?? config, mode)
  const boxes = scene.boxes.flatMap(b => (b.nodeId ? [{ ...b, id: b.nodeId }] : []))
  return configToERState(pinBoxes(config, mode, boxes, new Map()))
}

function retainAttributeLocations(before: ERState, next: ERState) {
  const prev = erScene(parseDiagram(erToJson(before)), 'attribute')
  const old = new Map(prev.boxes.filter(b => b.nodeId).map(b => [b.nodeId, b]))
  // Rebase dragged entities onto their diagram coordinates. Post-layout drag
  // deltas alone leave a newly inserted table in a previously occupied slot.
  const fieldStyle = before.entities.find(e => e.views?.attribute?.fieldStyle)?.views?.attribute?.fieldStyle
  const entities = next.entities.map(e => {
    const prior = old.get(e.id)
    if (!prior && !fieldStyle) return e
    const attribute = { fieldStyle, ...e.views?.attribute, x: prior?.x, y: prior?.y }
    return { ...e, views: { ...e.views, attribute }, attributeOffset: undefined }
  })
  const cfg = parseDiagram(erToJson({ ...next, entities }))
  // Keep explicitly adjusted relationship diamonds. Automatic diamonds
  // follow the newly computed corridors.
  const manual = cfg.nodes.filter(
    n => n.type === 'erDiamond' && (n.data.attributeOffset || n.data.views?.attribute?.locked)
  )
  if (!manual.length) return configToERState(cfg)
  const byId = new Map(
    erScene(cfg, 'attribute')
      .boxes.filter(b => b.nodeId)
      .map(b => [b.nodeId, b])
  )
  for (const node of manual) {
    const prev = old.get(node.id),
      current = byId.get(node.id)
    if (!prev || !current) continue
    const delta = { x: prev.x - current.x, y: prev.y - current.y }
    cfg.nodes = moveAttribute(cfg.nodes, { id: node.id, delta })
  }
  return configToERState(cfg)
}

export function mergeSchema(old: ERState, incoming: ERState, options: UpdateOptions) {
  const byName = new Map(old.entities.filter(e => e.sqlOrigin).map(e => [e.sqlOrigin!.table, e]))
  const legacy = new Map(old.entities.filter(e => !e.sqlOrigin).map(e => [e.id, e]))
  const ids = new Set([...old.entities.map(e => e.id), ...old.relationships.map(r => r.diamondId ?? 'dia_' + r.id)])
  const remap = new Map<string, string>()
  const entities = incoming.entities.map(e => {
    const prev = (e.sqlOrigin && byName.get(e.sqlOrigin.table)) ?? legacy.get(e.id)
    const id = prev?.id ?? allocate(ids, e.id)
    remap.set(e.id, id)
    if (!prev) return { ...e, id }
    const offsets = new Map(prev.fields?.map(f => [f.name, f.attributeOffset]))
    return {
      ...e,
      id,
      label: preserveLabel(prev, e, options.names),
      group: prev.group,
      ...(options.positions && {
        x: prev.x,
        y: prev.y,
        row: prev.row,
        col: prev.col,
        views: prev.views,
        attributeOffset: prev.attributeOffset,
        fields: e.fields?.map(f => ({ ...f, attributeOffset: offsets.get(f.name) })),
      }),
    }
  })
  for (const e of entities) {
    const j = e.junctionRelation
    if (j) e.junctionRelation = { ...j, source: remap.get(j.source)!, target: remap.get(j.target)! }
  }
  if (options.names)
    for (const e of entities) {
      const prior = old.entities.find(p => p.id === e.id)?.junctionRelation
      if (e.junction && prior && [prior.source, prior.target].every(id => entities.some(t => t.id === id)))
        e.junctionRelation = prior
    }
  const retained = new Set(entities.map(e => e.id))
  if (options.manual)
    for (const e of old.entities) {
      if (!e.sqlOrigin && !retained.has(e.id) && (!e.id.startsWith('ent_') || byName.size > 0)) {
        entities.push(e)
        retained.add(e.id)
      }
    }
  const prior = new Map(old.relationships.map(r => [relationKey(r), r]))
  const known = new Set<string>()
  const relationships: Relation[] = incoming.relationships.map(r => {
    const source = remap.get(r.source)!,
      target = remap.get(r.target)!
    const prev =
      prior.get(relationKey(r)) ??
      old.relationships.find(
        p => !p.sqlOrigin && p.diamondId === r.diamondId && p.source === source && p.target === target
      )
    if (prev) {
      known.add(prev.id)
      return {
        ...r,
        source,
        target,
        id: prev.id,
        diamondId: prev.diamondId,
        label: preserveLabel(prev, r, options.names),
        ...(options.positions && { views: prev.views, attributeOffset: prev.attributeOffset }),
      }
    }
    const diamondId = allocate(ids, r.diamondId ?? 'dia_' + r.id)
    return { ...r, source, target, diamondId, id: diamondId.replace(/^(dia_)+/, '') }
  })
  if (options.manual)
    for (const r of old.relationships) {
      if (
        !r.sqlOrigin &&
        !known.has(r.id) &&
        (!r.id.startsWith('rel_') || byName.size > 0) &&
        retained.has(r.source) &&
        retained.has(r.target)
      )
        relationships.push(r)
    }
  return { entities, relationships }
}

export function prepareSqlUpdate(source: SqlUpdateSource, options: UpdateOptions) {
  const { current, input, mode, rendered, predictor } = source
  const suggestions = inferRelationships(input, predictor)
  const keep = options.accepted ? eligiblePriorLinks(input, current, suggestions) : []
  const parsed = applyInferredRelationships(input, keep, predictor)
  const generated = sqlWithReview(parsed, predictor)
  const old = configToERState(parseDiagram(erToJson(current)))
  const before = options.positions && mode !== 'attribute' ? rememberPlacements(old, mode, rendered) : old
  let next = mergeSchema(before, configToERState(generated.config), options)
  if (
    options.positions &&
    (mode === 'attribute' ||
      before.entities.some(e => e.attributeOffset || e.views?.attribute?.locked || e.views?.attribute?.x != null))
  )
    next = retainAttributeLocations(old, next)
  return {
    next,
    changes: diff(old, next),
    kept: keep.length,
    review: generated.review,
    candidates: suggestions.filter(c => !keep.includes(c.id)),
  }
}
