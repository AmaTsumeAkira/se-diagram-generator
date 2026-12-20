import type { DiagramConfig, DiagramType, PortSide, ShapeView, ViewMode } from '../types/diagram'
import {
  center,
  clearSlot,
  pinBoxes,
  resetView,
  setViews,
  union,
  type CanvasBox,
  type Point,
} from './canvasGeometry'
import { configToERState, erToJson, layoutErState, type ERState } from './erEditor'
import { parseDiagram } from './configSerialize'
import { moveAttribute, resetAttributeMoves } from './erAttributeMove'
import { uid } from './uid'

type Edge = DiagramConfig['edges'][number]
export function relConfig(state: ERState) {
  return parseDiagram(erToJson(state))
}

export function removeShapes(type: DiagramType, config: DiagramConfig, ids: string[]) {
  const remove = new Set(ids)
  if (type === 'er') {
    const state = configToERState(config)
    return relConfig({
      entities: state.entities.filter(n => !remove.has(n.id)),
      relationships: state.relationships.filter(
        r => !remove.has(r.diamondId!) && !remove.has(r.source) && !remove.has(r.target)
      ),
    })
  }
  return {
    nodes: config.nodes.filter(n => !remove.has(n.id)),
    edges: config.edges.filter(e => !remove.has(e.id) && !remove.has(e.source) && !remove.has(e.target)),
  }
}

export function linkShapes(type: DiagramType, config: DiagramConfig, source: string, target: string, en = false) {
  const a = config.nodes.find(n => n.id === source),
    b = config.nodes.find(n => n.id === target)
  if (!a || !b || (source === target && !['class', 'sequence', 'er', 'activity'].includes(type))) return
  const edge: Edge = { id: uid(), source, target }
  if (type === 'er') {
    if (a.type !== 'erEntity' || b.type !== 'erEntity') return
    const state = configToERState(config)
    const id = uid()
    state.relationships.push({
      id,
      diamondId: 'dia_' + id,
      source,
      target,
      label: en ? 'Links' : '关联',
      sourceCard: '1',
      targetCard: 'N',
    })
    return { next: relConfig(state), edit: 'dia_' + id }
  }
  let edges = config.edges
  if (type === 'structure') {
    const descendants = new Set([target])
    for (const id of descendants) for (const e of edges) if (e.source === id) descendants.add(e.target)
    if (descendants.has(source)) return
    edges = edges.filter(e => e.target !== target)
  }
  if (type === 'usecase' || type === 'entity') {
    const owner = type === 'usecase' ? 'actor' : 'rectangle',
      child = type === 'usecase' ? 'usecase' : 'ellipse'
    if (b.type === owner && a.type === child) {
      edge.source = target
      edge.target = source
    } else if (a.type !== owner || b.type !== child) return
    if (edges.some(e => e.source === edge.source && e.target === edge.target)) return
    if (type === 'entity') edges = edges.filter(e => e.target !== edge.target)
    else edge.data = { shared: true }
  }
  if (type === 'class') edge.data = { relationType: 'association' }
  if (type === 'sequence') edge.data = { label: en ? 'Message' : '消息', messageType: 'sync' }
  const next = { nodes: config.nodes, edges: [...edges, edge] }
  return {
    next: type === 'structure' ? resetView(next, 'main', true) : next,
    edit: ['structure', 'entity', 'usecase'].includes(type) ? undefined : edge.id,
  }
}

export function reorderSequence(config: DiagramConfig, box: CanvasBox, delta: Point) {
  const message = box.kind === 'message'
  const items = message ? config.edges : config.nodes.filter(n => n.type === 'participant')
  const from = items.findIndex(item => item.id === box.id)
  const to = Math.max(0, Math.min(items.length - 1, from + Math.round(message ? delta.y / 60 : delta.x / 200)))
  if (from < 0 || from === to) return config
  const move = <T>(list: T[]) => {
    const copy = list.slice()
    copy.splice(to, 0, ...copy.splice(from, 1))
    return copy
  }
  if (message) return { ...config, edges: move(config.edges) }
  const participants = move(config.nodes.filter(n => n.type === 'participant'))
  let i = 0
  return { ...config, nodes: config.nodes.map(n => (n.type === 'participant' ? participants[i++] : n)) }
}

export function pinSelection(
  config: DiagramConfig,
  mode: ViewMode,
  boxes: CanvasBox[],
  ids: string[],
  locked: boolean
) {
  const next = mode === 'attribute' ? config : pinBoxes(config, mode, boxes, new Map())
  const changes = new Map<string, ShapeView>()
  for (const b of boxes)
    if (ids.includes(b.id)) {
      const prior = next.nodes.find(n => n.id === b.id)?.data.views?.[mode]
      changes.set(b.id, { ...prior, locked, ...(mode !== 'attribute' && { x: b.x, y: b.y }) })
    }
  return setViews(next, mode, changes)
}

export function autoPlace(config: DiagramConfig, mode: ViewMode) {
  if (mode === 'attribute') {
    const nodes = resetAttributeMoves(config.nodes)
    return { ...config, nodes: config.nodes.map((n, i) => (n.data.views?.attribute?.locked ? n : nodes[i])) }
  }
  const cleared = resetView(config, mode)
  if (mode !== 'chen') return cleared
  return relConfig(layoutErState(configToERState(cleared), 'auto'))
}

export function setPort(
  config: DiagramConfig,
  mode: ViewMode,
  boxes: CanvasBox[],
  id: string,
  end: 'sourceSide' | 'targetSide',
  owner: CanvasBox,
  pt: Point
) {
  const c = center(owner),
    dx = pt.x - c.x,
    dy = pt.y - c.y
  const side: PortSide =
    Math.abs(dx / owner.w) > Math.abs(dy / owner.h) ? (dx < 0 ? 'WEST' : 'EAST') : dy < 0 ? 'NORTH' : 'SOUTH'
  const next = pinBoxes(config, mode, boxes, new Map())
  const prior = next.nodes.find(n => n.id === id)?.data.views?.[mode]
  return setViews(next, mode, new Map([[id, { ...prior, [end]: side }]]))
}

export function reposition(
  config: DiagramConfig,
  mode: ViewMode,
  boxes: CanvasBox[],
  positions: Map<string, Point>,
  avoid = true
) {
  if (mode !== 'attribute') return pinBoxes(config, mode, boxes, positions, avoid)
  let nodes = config.nodes
  for (const b of boxes) {
    const p = positions.get(b.id)
    if (p && !b.locked) nodes = moveAttribute(nodes, { id: b.id, delta: { x: p.x - b.x, y: p.y - b.y } })
  }
  return { ...config, nodes }
}

export function movement(
  type: DiagramType,
  config: DiagramConfig,
  boxes: CanvasBox[],
  ids: string[],
  delta: Point,
  free = false
) {
  const selected = new Set(ids)
  if (type === 'entity') for (const e of config.edges) if (selected.has(e.source)) selected.add(e.target)
  const moving = boxes.filter(b => selected.has(b.id) && !b.locked)
  const ref = moving[0]
  const deltaAt = (axis: 'x' | 'y') => {
    if (!ref || free || type === 'sequence') return delta[axis]
    const value = center(ref)[axis] + delta[axis]
    let closest = 5
    let offset = 0
    for (const b of boxes) {
      if (selected.has(b.id)) continue
      const d = center(b)[axis] - value
      if (Math.abs(d) < closest) {
        closest = Math.abs(d)
        offset = d
      }
    }
    return delta[axis] + offset
  }
  const dx = deltaAt('x'),
    dy = deltaAt('y')
  return new Map(moving.map(b => [b.id, { x: b.x + dx, y: b.y + dy }]))
}

export interface ShapeClipboard {
  config: DiagramConfig
  ids: string[]
  boxes: CanvasBox[]
}
export function pasteShapes(
  type: DiagramType,
  mode: ViewMode,
  config: DiagramConfig,
  boxes: CanvasBox[],
  clip: ShapeClipboard
) {
  const selected = new Set(clip.ids)
  const copies = new Map(
    clip.config.nodes.filter(n => selected.has(n.id) && n.type !== 'erDiamond').map(n => [n.id, uid()])
  )
  const edges: Edge[] = []
  if (type === 'sequence' && !copies.size) {
    for (const e of clip.config.edges)
      if (selected.has(e.id) && [e.source, e.target].every(id => config.nodes.some(n => n.id === id)))
        edges.push({ ...e, id: uid() })
    if (edges.length) return { next: { ...config, edges: [...config.edges, ...edges] }, ids: edges.map(e => e.id) }
  }
  if (!copies.size) return
  const source = clip.boxes.filter(b => copies.has(b.id))
  const rect = union(source)
  const slot = clearSlot({ ...rect, x: rect.x + 32, y: rect.y + 32 }, boxes, 20)
  const byId = new Map(source.map(b => [b.id, b]))
  const base = type === 'sequence' || mode === 'attribute' ? config : pinBoxes(config, mode, boxes, new Map())
  const nodes = clip.config.nodes.flatMap(n => {
    const id = copies.get(n.id)
    if (!id) return []
    const b = byId.get(n.id)
    const data = {
      ...n.data,
      sqlOrigin: undefined,
      views:
        b && type !== 'sequence' && mode !== 'attribute'
          ? { [mode]: { x: b.x + slot.x - rect.x, y: b.y + slot.y - rect.y } }
          : undefined,
      attributeOffset: undefined,
    }
    return [{ ...n, id, data }]
  })
  const ids = [...copies.values()]
  if (type === 'er') {
    const state = configToERState({ nodes: [...base.nodes, ...nodes], edges: base.edges })
    for (const r of configToERState(clip.config).relationships) {
      const source = copies.get(r.source),
        target = copies.get(r.target)
      if (source && target)
        state.relationships.push({
          id: uid(),
          source,
          target,
          label: r.label,
          sourceRole: r.sourceRole,
          targetRole: r.targetRole,
          sourceCard: r.sourceCard,
          targetCard: r.targetCard,
        })
    }
    return { next: relConfig(state), ids }
  }
  for (const e of clip.config.edges) {
    const source = copies.get(e.source),
      target = copies.get(e.target)
    if (source && target) edges.push({ ...e, id: uid(), source, target })
    else if (
      target &&
      ['usecase', 'entity', 'structure'].includes(type) &&
      config.nodes.some(n => n.id === e.source)
    )
      edges.push({ ...e, id: uid(), target })
  }
  return { next: { nodes: [...base.nodes, ...nodes], edges: [...base.edges, ...edges] }, ids }
}

/** Retain geometry for the sidebar UML forms, which only emit semantic fields. */
export function restoreViews(type: DiagramType, current: DiagramConfig, next: DiagramConfig) {
  if (type === 'er' || type === 'flowchart') return next
  const saved = new Map(current.nodes.map(n => [n.id, n.data.views]))
  return {
    ...next,
    nodes: next.nodes.map(n => {
      const views = n.data.views ?? saved.get(n.id)
      return views ? { ...n, data: { ...n.data, views } } : n
    }),
  }
}
