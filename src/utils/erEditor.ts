import type { AttributeOffset, ERField, JunctionRelation, ShapeViews, SqlOrigin } from '../types/diagram'
import { parseDiagram, type ConfigLike } from './configSerialize'
import { parseEditorDiagram } from './editorInput'
import { compactChenLayout } from './erCompactLayout'
import { parseFieldsText } from './erFields'
import { layoutErEntities } from './erLayout'
import { collectERRelations } from './erRouting'
import { indexErDiamonds } from './erRelationNormalize'

export interface ERState {
  entities: {
    views?: ShapeViews
    sqlOrigin?: SqlOrigin
    id: string
    label: string
    nodeW?: number
    row?: number
    col?: number
    group?: string
    x?: number
    y?: number
    attributeOffset?: AttributeOffset
    /** 字段列表（字段环绕 / 表格型表示法使用，可由 SQL 导入或手动填写） */
    fields?: ERField[]
    junction?: boolean
    junctionRelation?: JunctionRelation
    /** Keep the exact text in this tab's draft only, never in the committed drawing. */
    fieldsText?: string
  }[]
  relationships: {
    views?: ShapeViews
    sqlOrigin?: SqlOrigin
    id: string
    label: string
    source: string
    target: string
    sourceRole?: string
    targetRole?: string
    sourceCard: string
    targetCard: string
    /** 显式几何：菱形中心坐标（px），缺省则自动取中点 */
    diamondId?: string
    diamondX?: number
    diamondY?: number
    attributeOffset?: AttributeOffset
    /** 显式几何：完整路径（源实体边缘 → 干线 → 目标实体边缘） */
    line?: number[][]
    sourceCardAt?: { x: number; y: number }
    targetCardAt?: { x: number; y: number }
  }[]
}

type Relation = ERState['relationships'][number]
export type LabelReview = Record<string, string>

export function labelKey(rel: Relation) {
  return JSON.stringify([rel.diamondId ?? rel.id, rel.source, rel.target, rel.label])
}

export function configToERState(cfg: ConfigLike): ERState {
  const entities = cfg.nodes.filter(n => n.type === 'erEntity').map(({ id, data }) => ({
    id, label: data.label, nodeW: data.nodeW, row: data.row, col: data.col, group: data.group,
    x: data.x, y: data.y, views: data.views, sqlOrigin: data.sqlOrigin, fields: data.fields, junction: data.junction === true || undefined,
    junctionRelation: data.junctionRelation, attributeOffset: data.attributeOffset,
  }))
  const diamonds = cfg.nodes.filter(n => n.type === 'erDiamond')
  const byRelation = indexErDiamonds(diamonds)
  const { relations, manual } = collectERRelations(
    diamonds.map(n => ({ id: n.id, label: n.data.label })), cfg.edges,
  )
  const placedEdges = new Map(cfg.edges.filter(e => Array.isArray(e.data?.line)).map(e => [e.id, e.data]))
  const relationships = relations.map(rel => {
    const placed = placedEdges.get('e_' + rel.id)
    const diamond = byRelation.get(rel.id)
    return {
      id: rel.id, label: rel.label,
      source: rel.srcId, target: rel.tgtId, sourceRole: rel.sourceRole, targetRole: rel.targetRole,
      sourceCard: rel.srcCard, targetCard: rel.tgtCard,
      diamondId: diamond?.id, diamondX: diamond?.data.x, diamondY: diamond?.data.y,
      attributeOffset: diamond?.data.attributeOffset,
      views: diamond?.data.views, sqlOrigin: diamond?.data.sqlOrigin,
      line: manual.get(rel.id),
      sourceCardAt: placed?.sourceCardAt as { x: number; y: number } | undefined,
      targetCardAt: placed?.targetCardAt as { x: number; y: number } | undefined,
    }
  })
  return { entities, relationships }
}

/** The draft JSON already includes the edited fields. Keep the original fields as
 * the reference for matching moves when the user changes the raw text again.
 * Only pass a base with the same content revision as the draft. */
export function restoreERForm(cfg: ConfigLike, fields?: Record<string, string>, base?: ConfigLike): ERState {
  const form = configToERState(cfg)
  if (!fields) return form
  const original = base && new Map(base.nodes.filter(n => n.type === 'erEntity').map(n => [n.id, n.data]))
  for (const entity of form.entities) {
    const text = fields[entity.id]
    if (typeof text !== 'string') continue
    entity.fieldsText = text
    if (!original) continue
    const table = original.get(entity.id)
    entity.fields = table?.fields
    entity.junction = table?.junction === true || undefined
    entity.junctionRelation = table?.label === entity.label ? table.junctionRelation : undefined
  }
  return form
}

function withFieldMoves(fields: ERField[] | undefined, previous: ERField[] = []) {
  if (!fields) return
  const old = new Map(previous.map(f => [f.name, f.attributeOffset]))
  // A one-line rename keeps its position. A reorder follows field names.
  const renamed = fields.length === previous.length && fields.filter((f, i) => f.name !== previous[i].name).length === 1
  return fields.map((field, i) => {
    const offset = renamed ? previous[i].attributeOffset : old.get(field.name)
    if (offset === field.attributeOffset) return field
    const next = { ...field }
    if (offset) next.attributeOffset = offset
    else delete next.attributeOffset
    return next
  })
}

/** Merge a drag, undo or reset without overwriting unapplied form edits or newly confirmed FKs. */
export function syncAttributeMoves(draft: ERState, saved: ERState): ERState {
  const tables = new Map(saved.entities.map(e => [e.id, e]))
  const links = new Map(saved.relationships.map(r => [r.id, r]))
  return {
    entities: draft.entities.map(e => {
      const table = tables.get(e.id)
      if (!table) return e
      return { ...e, views: table.views, attributeOffset: table.attributeOffset, fields: withFieldMoves(e.fields, table.fields) }
    }),
    relationships: draft.relationships.map(r => ({ ...r, views: links.get(r.id)?.views, attributeOffset: links.get(r.id)?.attributeOffset })),
  }
}

/** Only Chen display collapses junctions. Stored data and the editor keep both original foreign keys. */
export function chenProjection(state: ERState): ERState {
  const junctions = state.entities.filter(e => e.junction)
  if (!junctions.length) return state

  // A subsequent edit may have added references or changed cardinality since SQL import.
  const incoming = new Map<string, ERState['relationships']>()
  const referenced = new Set<string>()
  for (const rel of state.relationships) {
    const list = incoming.get(rel.target) ?? []
    list.push(rel)
    incoming.set(rel.target, list)
    referenced.add(rel.source)
  }
  const folded = new Set<string>()
  const links: ERState['relationships'] = []
  for (const entity of junctions) {
    const parents = incoming.get(entity.id)
    if (referenced.has(entity.id) || parents?.length !== 2) continue
    const [a, b] = parents
    if (a.source === b.source || parents.some(p => p.sourceCard !== '1' || p.targetCard !== 'N')) continue
    folded.add(entity.id)
    const hint = entity.junctionRelation
    const valid = hint && typeof hint.label === 'string' &&
      ((hint.source === a.source && hint.target === b.source) || (hint.source === b.source && hint.target === a.source))
    links.push({
      id: a.id, diamondId: a.diamondId, views: a.views, label: valid ? hint.label : entity.label,
      source: valid ? hint.source : a.source, target: valid ? hint.target : b.source, sourceCard: 'M', targetCard: 'N',
    })
  }
  if (!folded.size) return state
  return {
    entities: state.entities.filter(e => !folded.has(e.id)),
    relationships: [...links, ...state.relationships.filter(r => !folded.has(r.target))],
  }
}

export function erToJson(state: ERState, clearAttributeMoves = false): string {
  const nodes: Record<string, unknown>[] = []
  const edges: Record<string, unknown>[] = []
  // Full paths use e_<relation id> for routing. Never let an automatically named
  // half-edge reuse one of those IDs or another pair containing underscores.
  const edgeIds = new Set(state.relationships.filter(rel => (rel.line?.length ?? 0) >= 2).map(rel => 'e_' + rel.id))
  function halfEdgeId(source: string, target: string) {
    const base = `e_${source}_${target}`
    let id = base, suffix = 1
    while (edgeIds.has(id)) id = `${base}_${++suffix}`
    edgeIds.add(id)
    return id
  }
  state.entities.forEach((ent) => {
    const fields = ent.fieldsText === undefined ? ent.fields : withFieldMoves(parseFieldsText(ent.fieldsText), ent.fields)
    nodes.push({
      id: ent.id, type: 'erEntity', label: ent.label, nodeW: ent.nodeW, row: ent.row, col: ent.col,
      group: ent.group?.trim() || undefined, x: ent.x, y: ent.y, fields,
      attributeOffset: ent.attributeOffset, views: ent.views, sqlOrigin: ent.sqlOrigin,
      junction: ent.fieldsText === undefined ? ent.junction : undefined,
      junctionRelation: ent.fieldsText === undefined && ent.junction ? ent.junctionRelation : undefined,
    })
  })
  state.relationships.forEach((rel) => {
    const diamondId = rel.diamondId ?? `dia_${rel.id}`
    nodes.push({ id: diamondId, type: 'erDiamond', label: rel.label, x: rel.diamondX, y: rel.diamondY,
      attributeOffset: rel.attributeOffset, views: rel.views, sqlOrigin: rel.sqlOrigin })
    if (rel.line && rel.line.length >= 2) {
      // 显式几何：单条完整正交折线
      edges.push({
        id: `e_${rel.id}`,
        source: rel.source,
        target: rel.target,
        data: { sourceCard: rel.sourceCard, sourceRole: rel.sourceRole, targetCard: rel.targetCard, targetRole: rel.targetRole,
          line: rel.line, sourceCardAt: rel.sourceCardAt, targetCardAt: rel.targetCardAt },
      })
    } else {
      // 自动布局：实体->菱形 / 菱形->实体 两段
      edges.push({
        id: halfEdgeId(rel.source, diamondId),
        source: rel.source,
        target: diamondId,
        data: { sourceCard: rel.sourceCard, sourceRole: rel.sourceRole, targetCard: '' },
      })
      edges.push({
        id: halfEdgeId(diamondId, rel.target),
        source: diamondId,
        target: rel.target,
        data: { sourceCard: '', targetCard: rel.targetCard, targetRole: rel.targetRole },
      })
    }
  })
  return clearAttributeMoves ? JSON.stringify({ nodes, edges }, (key, value) => key === 'attributeOffset' ? undefined : value) : JSON.stringify({ nodes, edges }, null, 2)
}

/** Auto mode defers routing to the renderer. Only a manual center pins coordinates. */
export function layoutErState(s: ERState, center: string): ERState {
  const clean: ERState = {
    ...s,
    relationships: s.relationships.map(rel => ({ ...rel, line: undefined, diamondX: undefined, diamondY: undefined, sourceCardAt: undefined, targetCardAt: undefined })),
    entities: s.entities.map(e => ({ ...e, row: undefined, col: undefined, x: undefined, y: undefined, nodeW: undefined })),
  }
  if (center === 'auto') return clean

  // Pin ports and diamonds together with the boxes. Re-routing the boxes alone
  // would funnel multiple branches through the same point on the selected hub.
  const compact = compactChenLayout(parseDiagram(erToJson(clean)), center)
  const pinned = compact && configToERState(compact)
  const placed = pinned?.entities ?? layoutErEntities(clean.entities, clean.relationships, { centerId: center })
  const pos = new Map<string, { x?: number; y?: number; nodeW?: number }>(placed.map(p => [p.id, p]))
  return {
    ...clean,
    relationships: pinned?.relationships ?? clean.relationships,
    entities: clean.entities.map(e => {
      const p = pos.get(e.id)
      return { ...e, x: p?.x, y: p?.y, nodeW: p?.nodeW }
    }),
  }
}

/** Drafts retain edits immediately, but pinning a center should only run once at Apply time. */
export function finalizeErDraft(json: string, centerId: unknown): string {
  if (typeof centerId !== 'string' || !centerId || centerId === 'auto') return json
  const state = configToERState(parseEditorDiagram('er', json))
  if (!state.entities.some(entity => entity.id === centerId)) return json
  return erToJson(layoutErState(state, centerId))
}
