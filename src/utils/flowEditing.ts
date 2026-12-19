import type { Edge, XYPosition } from '@xyflow/react'
import type { DiagramConfig } from '../types/diagram'
import { nodeSize, positioned, type FlowScene } from './flowSvg'
import { flowType, type FlowSymbol, type FlowNode, type FlowSide } from './flowShapes'
import { uid } from './uid'

export interface FlowTools {
  insert: (symbol: FlowSymbol, label: string, screen?: XYPosition) => void
  hover: (screen?: XYPosition) => void
  arrange: () => void
  clear: () => void
}

export interface Link {
  source: string
  target: string
  sourceSide?: FlowSide
  targetSide?: FlowSide
}

/** Keep the centers of the existing shapes when changing a graph by hand. */
export function pinFlow(config: DiagramConfig, scene: FlowScene): DiagramConfig {
  if (config.nodes.every(positioned)) return config
  return { ...config, nodes: config.nodes.map(node => {
    const box = scene.placed.get(node.id)!
    return { ...node, data: { ...node.data, x: box.cx, y: box.cy } }
  }) }
}

export function arrangeFlow(config: DiagramConfig): DiagramConfig {
  const nodes = config.nodes.map(node => {
    const data = { ...node.data }
    delete data.x
    delete data.y
    return { ...node, data }
  })
  const edges = config.edges.map(edge => {
    const data = { ...edge.data }
    delete data.sourceSide
    delete data.targetSide
    return { ...edge, data }
  })
  return { nodes, edges }
}

export function flowNode(symbol: FlowSymbol, label: string): FlowNode {
  const type = flowType(symbol)
  const data = symbol === type ? { label } : { label, flowShape: symbol }
  return { id: uid(), type, data, position: { x: 0, y: 0 } }
}

export function changeSymbol(config: DiagramConfig, id: string, symbol: FlowSymbol): DiagramConfig {
  const type = flowType(symbol)
  return { ...config, nodes: config.nodes.map(node => {
    if (node.id !== id) return node
    const data = { ...node.data }
    if (symbol === type) delete data.flowShape
    else data.flowShape = symbol
    return { ...node, type, data }
  }) }
}

export function linkFlow(config: DiagramConfig, link: Link, yes: string, no: string, replace?: Edge) {
  const { source, target, sourceSide, targetSide } = link
  if (!config.nodes.some(n => n.id === source) || !config.nodes.some(n => n.id === target)) return
  if (source === target && sourceSide === targetSide) return
  const outgoing = config.edges.filter(e => e.source === source && e.id !== replace?.id)
  if (outgoing.some(e => e.target === target && e.data?.sourceSide === sourceSide && e.data?.targetSide === targetSide)) return
  const data = { ...replace?.data, sourceSide, targetSide }
  if (replace) return { ...config, edges: config.edges.map(e => e.id === replace.id ? { ...e, source, target, data } : e) }
  const decision = config.nodes.find(n => n.id === source)?.type === 'decision'
  const label = decision ? [yes, no].find(l => !outgoing.some(e => (e.data?.label || e.label) === l)) : undefined
  return { ...config, edges: [...config.edges, { id: uid(), source, target, data, label }] }
}

interface EdgeDrop {
  edge: Edge
  at: XYPosition
  vertical: boolean
}

export function flowEdgeAt(scene: FlowScene, point: XYPosition, radius: number) {
  let result: EdgeDrop | undefined
  for (const path of scene.paths) {
    for (let i = 1; i < path.points.length; i++) {
      const [x, y] = path.points[i], [u, v] = path.points[i - 1]
      const at = { x: Math.max(Math.min(x, u), Math.min(Math.max(x, u), point.x)),
        y: Math.max(Math.min(y, v), Math.min(Math.max(y, v), point.y)) }
      const distance = Math.hypot(at.x - point.x, at.y - point.y)
      if (distance < radius) {
        radius = distance
        result = { edge: path.edge, at, vertical: x === u }
      }
    }
  }
  return result
}

/** Snap to the nearest centre on each axis, independent of the zoom level. */
export function alignFlow(scene: FlowScene, point: XYPosition, tolerance: number, skip?: string) {
  const guides: Partial<XYPosition> = {}
  let dx = tolerance, dy = tolerance
  for (const box of scene.placed.values()) {
    if (box.node.id === skip) continue
    const x = Math.abs(box.cx - point.x), y = Math.abs(box.cy - point.y)
    if (x < dx) { guides.x = box.cx; dx = x }
    if (y < dy) { guides.y = box.cy; dy = y }
  }
  return guides
}

function freePosition(scene: FlowScene, { w, h }: { w: number; h: number }, center: XYPosition, gap = 20) {
  const boxes = [...scene.placed.values()]
  const available = (x: number, y: number) => boxes.every(b =>
    Math.abs(b.cx - x) >= (b.w + w) / 2 + gap || Math.abs(b.cy - y) >= (b.h + h) / 2 + gap)
  if (available(center.x, center.y)) return center
  const options = boxes.flatMap(b => [
    { x: b.cx + (b.w + w) / 2 + 48, y: b.cy }, { x: b.cx - (b.w + w) / 2 - 48, y: b.cy },
    { x: b.cx, y: b.cy + (b.h + h) / 2 + 40 }, { x: b.cx, y: b.cy - (b.h + h) / 2 - 40 },
  ])
  const dist = (p: XYPosition) => Math.hypot(p.x - center.x, p.y - center.y)
  return options.sort((a, b) => dist(a) - dist(b)).find(p => available(p.x, p.y)) ?? center
}

export function copyFlow(config: DiagramConfig, selected: string[]): DiagramConfig {
  const ids = new Set(selected)
  return {
    nodes: config.nodes.filter(n => ids.has(n.id)),
    edges: config.edges.filter(e => ids.has(e.source) && ids.has(e.target)),
  }
}

/** Copy the selected subgraph as a unit. The clipboard contains no links to
 * other shapes, and every paste gets new IDs without changing the original. */
export function pasteFlow(config: DiagramConfig, scene: FlowScene, group: DiagramConfig) {
  const ids = new Map(group.nodes.map(n => [n.id, uid()]))
  const bounds = group.nodes.map(node => ({ ...nodeSize(node), x: node.data.x!, y: node.data.y! }))
  const left = Math.min(...bounds.map(p => p.x - p.w / 2)), right = Math.max(...bounds.map(p => p.x + p.w / 2))
  const top = Math.min(...bounds.map(p => p.y - p.h / 2)), bottom = Math.max(...bounds.map(p => p.y + p.h / 2))
  const w = right - left, h = bottom - top
  const at = freePosition(scene, { w, h }, { x: right + 40 + w / 2, y: top + h / 2 })
  const dx = at.x - left - w / 2, dy = at.y - top - h / 2
  const nodes = group.nodes.map(n => ({
    ...n, id: ids.get(n.id)!, data: { ...n.data, x: n.data.x! + dx, y: n.data.y! + dy },
  }))
  const edges = group.edges.map(e => ({ ...e, id: uid(), source: ids.get(e.source)!, target: ids.get(e.target)! }))
  return { next: { nodes: [...config.nodes, ...nodes], edges: [...config.edges, ...edges] }, ids: [...ids.values()], at }
}

// Open just enough space along the selected line. Move the two sides together
// as blocks so previously aligned rows/columns stay aligned and cannot overlap.
function makeRoom(scene: FlowScene, nodes: FlowNode[], node: FlowNode, { at, vertical }: EdgeDrop) {
  const { w, h } = nodeSize(node)
  const axis = vertical ? 'y' : 'x'
  let before = 0, after = 0
  for (const box of scene.placed.values()) {
    if (vertical ? Math.abs(box.cx - at.x) >= (w + box.w) / 2 + 6 : Math.abs(box.cy - at.y) >= (h + box.h) / 2 + 6) continue
    const d = vertical ? box.cy - at.y : box.cx - at.x
    const room = (vertical ? (h + box.h) / 2 : (w + box.w) / 2) + 32
    if (d < 0) before = Math.max(before, room + d)
    else after = Math.max(after, room - d)
  }
  if (!before && !after) return nodes
  return nodes.map(n => {
    const value = n.data[axis]!
    const offset = value < at[axis] ? -before : after
    return offset ? { ...n, data: { ...n.data, [axis]: value + offset } } : n
  })
}

/** Dropping on a connector splits that exact edge. Keep its original branch
 * name at the source and its destination port at the far end. */
export function insertSymbol(config: DiagramConfig, scene: FlowScene, node: FlowNode, center: XYPosition,
  yes: string, drop?: EdgeDrop, dragged = false): DiagramConfig {
  const current = pinFlow(config, scene)
  const position = drop?.at ?? freePosition(scene, nodeSize(node), center, dragged ? 0 : 20)
  const existing = drop ? makeRoom(scene, current.nodes, node, drop) : current.nodes
  const nodes = [...existing, { ...node, data: { ...node.data, ...position } }]
  if (!drop) return { nodes, edges: current.edges }
  const route = drop.edge
  const edges = current.edges.map(e => e.id === route.id ?
    { ...e, target: node.id, data: { ...e.data, targetSide: undefined } } : e)
  edges.push({ id: uid(), source: node.id, target: route.target, data: { targetSide: route.data?.targetSide },
    label: node.type === 'decision' ? yes : undefined })
  return { nodes, edges }
}

export function renameFlow(config: DiagramConfig, id: string, kind: 'node' | 'edge', label: string): DiagramConfig {
  if (kind === 'node') return { ...config, nodes: config.nodes.map(n => n.id === id
    ? { ...n, data: { ...n.data, label } } : n) }
  return { ...config, edges: config.edges.map(e => {
    if (e.id !== id) return e
    const data = { ...e.data }
    delete data.label
    return { ...e, label, data }
  }) }
}
