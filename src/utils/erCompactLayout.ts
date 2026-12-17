import type { DiagramConfig } from '../types/diagram'
import { bounds, textWidth, erGroupBox } from './diagramGeometry'
import { ER_ENT_H, estimateEntityWidth } from './erLayout'
import { canArrangeChen } from './erPlacement'
import { indexErDiamonds } from './erRelationNormalize'
import { collectERRelations, diamondOnPath, type ERRelationInput } from './erRouting'

type Entity = DiagramConfig['nodes'][number]
type Box = { x: number; y: number; w: number; h: number }
type Block = Map<string, Box>
type Link = { other: Entity; relation: ERRelationInput }

const width = (n: Entity) => estimateEntityWidth(n.data.label, n.data.fontSize)
const centered = (n: Entity, x: number, y: number): Box =>
  ({ x: x - width(n) / 2, y: y - ER_ENT_H / 2, w: width(n), h: ER_ENT_H })
export const diamondHalfWidth = (label: string) => Math.max(28, Math.ceil(textWidth(label, 14) * 0.8) + 5)
const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
const overlaps = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap

function components(entities: Entity[], adj: Map<string, Link[]>) {
  const visited = new Set<string>()
  const blocks: Entity[][] = []
  for (const entity of entities) {
    if (visited.has(entity.id)) continue
    const queue = [entity]
    visited.add(entity.id)
    for (const current of queue) {
      for (const { other } of adj.get(current.id)!) {
        if (!visited.has(other.id)) {
          visited.add(other.id)
          queue.push(other)
        }
      }
    }
    blocks.push(queue)
  }
  return blocks
}

/** A chain has a single axis. Center alignment works even when the labels have different widths. */
function chain(nodes: Entity[], adj: Map<string, Link[]>, pitch: number) {
  const block: Block = new Map()
  let next: Entity | undefined = nodes.find(node => adj.get(node.id)!.length === 1)
  while (next) {
    const id: string = next.id
    const horizontal = nodes.length === 2
    block.set(id, centered(next, horizontal ? block.size * (Math.max(...nodes.map(width)) + 136) : 0,
      horizontal ? 0 : block.size * pitch))
    next = adj.get(id)!.find(l => !block.has(l.other.id))?.other
  }
  return block
}

/** Surround the hub with two aligned rows and one neighbor on either side. */
function ring(hub: Entity, links: Link[], pitch: number, scale: number) {
  const ordered = [...links].sort((a, b) =>
    Number(a.relation.srcId === hub.id) - Number(b.relation.srcId === hub.id))
  const block: Block = new Map([[hub.id, centered(hub, 0, 0)]])
  const span = (node: Entity) => node.data.group
    ? erGroupBox([centered(node, 0, 0)], node.data.group).w : width(node)
  const side = (leaf: Entity, sign: number) => {
    const x = (width(hub) + span(leaf)) / 2 + 136 * scale
    block.set(leaf.id, centered(leaf, sign * x, 0))
  }
  const row = (leaves: Link[], sign: number) => {
    const count = leaves.length
    // For a pair, keep the inner edges close enough to project onto the hub even with unequal labels.
    const gap = 34
    const y = sign * (pitch + Math.max(0, count - 2) * 30 * scale)
    const step = Math.max(...leaves.map(l => span(l.other))) + gap
    leaves.forEach(({ other }, i) => {
      const x = (i - (count - 1) / 2) * (count === 2 ? span(other) + gap : step)
      block.set(other.id, centered(other, x, y))
    })
  }
  if (ordered.length === 3) {
    ordered.sort((a, b) => Number(!!a.other.data.group) - Number(!!b.other.data.group))
    row([ordered[0]], -1)
    row([ordered[1]], 1)
    side(ordered[2].other, 1)
  } else {
    const upper = Math.ceil((ordered.length - 2) / 2)
    row(ordered.slice(0, upper), -1)
    side(ordered[upper].other, 1)
    row(ordered.slice(upper + 1, -1).reverse(), 1)
    side(ordered[ordered.length - 1].other, -1)
  }
  return block
}

/**
 * Multi-level trees use a central root and consecutive leaf intervals. Keeping each
 * subtree in its own interval prevents crossings between parent-child edges.
 */
function layeredTree(nodes: Entity[], adj: Map<string, Link[]>, pitch: number, scale: number) {
  const block: Block = new Map()
  const degree = new Map(nodes.map(n => [n.id, adj.get(n.id)!.length]))
  let leaves = nodes.filter(n => degree.get(n.id) === 1)
  let remaining = nodes.length
  while (remaining > 2) {
    const next: Entity[] = []
    remaining -= leaves.length
    for (const leaf of leaves) {
      for (const { other } of adj.get(leaf.id)!) {
        const left = degree.get(other.id)! - 1
        degree.set(other.id, left)
        if (left === 1) next.push(other)
      }
    }
    leaves = next
  }
  const root = leaves.reduce((a, b) => adj.get(a.id)!.length >= adj.get(b.id)!.length ? a : b)
  const spacing = (Math.max(...nodes.map(width)) + 72) * scale
  let leaf = 0
  function visit(node: Entity, parent: Entity | undefined, depth: number): number {
    const children = adj.get(node.id)!.filter(l => l.other !== parent)
    const x = children.map(l => visit(l.other, node, depth + 1))
    const cx = x.length ? (x[0] + x[x.length - 1]) / 2 : spacing * leaf++
    block.set(node.id, centered(node, cx, depth * pitch))
    return cx
  }
  visit(root, undefined, 0)
  return block
}

/** Translate entire components, never individual entities. Also keep detached group members together. */
function pack(blocks: Block[], entities: Entity[], singles: Entity[]) {
  const groups = new Map<string, Entity[]>()
  for (const e of entities) {
    if (!e.data.group) continue
    const members = groups.get(e.data.group) ?? []
    members.push(e)
    groups.set(e.data.group, members)
  }
  const loose: Block[] = []
  const frames = new Map<Block, Box[]>()
  for (const [name, members] of groups) {
    const owners = blocks.filter(block => members.some(e => block.has(e.id)))
    if (owners.length > 1) return
    const block = owners[0] ?? new Map<string, Box>()
    const anchor = members.find(e => block.has(e.id))
    const origin = anchor ? center(block.get(anchor.id)!) : { x: 0, y: 0 }
    let offset = 1
    const colWidth = Math.max(...members.map(width)) + 40
    const cols = Math.ceil(Math.sqrt(members.length))
    for (const [i, e] of members.entries()) {
      if (block.has(e.id)) continue
      const x = anchor ? origin.x : i % cols * colWidth
      const y = anchor ? origin.y + offset++ * 82 : Math.floor(i / cols) * 82
      block.set(e.id, centered(e, x, y))
    }
    if (!anchor) loose.push(block)
    const frame = erGroupBox(members.map(e => block.get(e.id)!), name)
    for (const [id, box] of block) {
      if (!members.some(e => e.id === id) && overlaps(frame, box, 8)) return
    }
    frames.set(block, [...(frames.get(block) ?? []), frame])
  }
  for (const node of singles.filter(e => !e.data.group)) {
    loose.push(new Map([[node.id, centered(node, 0, 0)]]))
  }
  const parts = [...blocks, ...loose].map(block => {
    const box = bounds([...block.values(), ...(frames.get(block) ?? [])])
    return { block, axis: box.h / 2, ...box }
  })
  // Let detached modules occupy the space under narrow components first.
  if (blocks.length && loose.length) {
    const columns = parts.slice(0, blocks.length)
    for (const extra of parts.slice(blocks.length)) {
      const col = columns.reduce((a, b) => a.h < b.h || (a.h === b.h && a.w < b.w) ? a : b)
      const combined = col.h + 52 + extra.h
      if (combined > Math.max(...columns.map(c => c.h)) * 1.55) break
      const dx = col.x + (col.w - extra.w) / 2 - extra.x
      const dy = col.y + col.h + 52 - extra.y
      for (const [id, box] of extra.block) col.block.set(id, { ...box, x: box.x + dx, y: box.y + dy })
      col.x = Math.min(col.x, extra.x + dx)
      col.w = Math.max(col.w, extra.w)
      col.h = combined
      parts.splice(blocks.length, 1)
    }
  }
  const placed: Block = new Map()
  const gap = 80
  const place = (part: typeof parts[number], x: number, y: number) => {
    for (const [id, box] of part.block) placed.set(id, { ...box, x: x + box.x - part.x, y: y + box.y - part.y })
  }
  const totalArea = parts.reduce((sum, part) => sum + (part.w + gap) * (part.h + gap), 0)
  const limit = Math.max(Math.sqrt(totalArea * 2), ...parts.map(p => p.w))
  let y = 60
  for (let i = 0; i < parts.length;) {
    let end = i, rowW = 0, above = 0, below = 0
    while (end < parts.length) {
      const part = parts[end]
      if (end > i && rowW + part.w > limit && !(i === 0 && end === 1 && blocks.length === 2)) break
      rowW += part.w + gap
      above = Math.max(above, part.axis)
      below = Math.max(below, part.h - part.axis)
      end++
    }
    let x = 60
    for (; i < end; i++) {
      const part = parts[i]
      place(part, x, y + above - part.axis)
      x += part.w + gap
    }
    y += above + below + 60
  }
  const borders: Box[] = []
  for (const [title, members] of groups) {
    const { x, y, w, h } = erGroupBox(members.map(n => placed.get(n.id)!), title)
    borders.push({ x, y, w, h: 24 }, { x, y: y + h, w, h: 1 }, { x, y, w: 1, h }, { x: x + w, y, w: 1, h })
  }
  return { placed, borders }
}

/** Distribute vertical links in target order so that adjacent branches never need to cross. */
function orthogonalLines(placed: Block, relations: ERRelationInput[]) {
  const lines = new Map<string, number[][]>()
  const faces = new Map<Box, { up: Box[]; down: Box[] }>()
  const face = (a: Box, b: Box) => {
    if (!faces.has(a)) faces.set(a, { up: [], down: [] })
    return b.y < a.y ? faces.get(a)!.up : faces.get(a)!.down
  }
  for (const rel of relations) {
    const a = placed.get(rel.srcId)!, b = placed.get(rel.tgtId)!
    if (a.y === b.y) {
      const y = center(a).y
      const right = b.x > a.x
      lines.set(rel.id, [[right ? a.x + a.w : a.x, y], [right ? b.x : b.x + b.w, y]])
    } else {
      face(a, b).push(b)
      face(b, a).push(a)
    }
  }
  for (const { up, down } of faces.values()) {
    for (const row of [up, down]) row.sort((a, b) => center(a).x - center(b).x)
  }
  const port = (a: Box, b: Box) => {
    const row = face(a, b)
    const i = row.indexOf(b)
    const offset = row.length === 1 ? 0 : (i / (row.length - 1) - 0.5) * (a.w - 20)
    const limit = Math.abs(center(b).x - center(a).x)
    const x = center(a).x + Math.sign(offset) * Math.min(Math.abs(offset), limit)
    return { x, y: b.y < a.y ? a.y : a.y + a.h, rank: Math.min(i, row.length - 1 - i), count: row.length }
  }
  for (const rel of relations) {
    if (lines.has(rel.id)) continue
    const a = placed.get(rel.srcId)!, b = placed.get(rel.tgtId)!
    const start = port(a, b), end = port(b, a)
    const fits = (x: number, box: Box) => x >= box.x + 8 && x <= box.x + box.w - 8
    // A shared x on both faces yields a single straight link, even for off-center ports.
    if (end.count === 1 && fits(start.x, b)) end.x = start.x
    else if (start.count === 1 && fits(end.x, a)) start.x = end.x
    const line = [[start.x, start.y]]
    if (start.x !== end.x) {
      // Outer branches leave the vertical bundle first, each at a distinct height.
      const [parent, child] = start.count >= end.count ? [start, end] : [end, start]
      // Keep more than half of the span on the less crowded leaf side for diamonds.
      const depth = Math.max(Math.floor(parent.count / 2), parent.rank + 1)
      const y = parent.y + (child.y - parent.y) * (parent.rank + 1) / (2 * depth + 1)
      line.push([start.x, y], [end.x, y])
    }
    line.push([end.x, end.y])
    lines.set(rel.id, line)
  }
  return lines
}

function hits(points: number[][], box: Box, pad: number) {
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [tx, ty] = points[i]
    if (Math.min(x, tx) <= box.x + box.w + pad && Math.max(x, tx) >= box.x - pad &&
        Math.min(y, ty) <= box.y + box.h + pad && Math.max(y, ty) >= box.y - pad) return true
  }
  return false
}

function route(placed: Block, borders: Box[], relations: ERRelationInput[], diamonds: Map<string, Entity>) {
  const boxes = new Map(placed)
  const lines = orthogonalLines(placed, relations)
  const links = relations.map(rel => {
    const line = lines.get(rel.id)!
    const { x, y } = diamondOnPath(line)
    const diamond = diamonds.get(rel.id)!
    const hw = diamondHalfWidth(rel.label)
    boxes.set(diamond.id, { x: x - hw, y: y - 16, w: hw * 2, h: 32 })
    return { rel, line, diamond }
  })
  const obstacles = [...boxes.values()]
  if (obstacles.some((b, i) => obstacles.slice(0, i).some(a => overlaps(a, b, 10)))) return
  for (const { rel, line, diamond } of links) {
    for (const [id, box] of boxes) {
      if (id !== rel.srcId && id !== rel.tgtId && id !== diamond.id && hits(line, box, 5)) return
    }
  }

  // Cardinalities and diamonds must not touch group borders or the group's title.
  if (links.some(({ diamond }) => borders.some(b => overlaps(b, boxes.get(diamond.id)!, 3)))) return
  obstacles.push(...borders)
  const card = (line: number[][], end: number, text: string) => {
    const i = end ? line.length - 1 : 0
    const [x, y] = line[i], [tx, ty] = line[end ? i - 1 : 1]
    const len = Math.hypot(tx - x, ty - y)
    const dx = (tx - x) / len, dy = (ty - y) / len
    const w = textWidth(text, 14) + 4
    const side = Math.abs(dx) < 0.01 ? Math.sign(dy) : Math.sign(dx)
    for (const along of [22, 32, 42, 52]) {
      if (along > len - 10) break
      for (const normal of [side * 14, -side * 14, side * 24, -side * 24]) {
        const p = { x: x + dx * along + dy * normal, y: y + dy * along - dx * normal }
        const label = { x: p.x - w / 2, y: p.y - 9, w, h: 18 }
        if (obstacles.some(b => overlaps(label, b, 3)) || links.some(l => hits(l.line, label, 1))) continue
        obstacles.push(label)
        return p
      }
    }
  }
  const edges: DiagramConfig['edges'] = []
  for (const { rel, line } of links) {
    const sourceCardAt = card(line, 0, [rel.srcCard, rel.sourceRole].filter(Boolean).join(' '))
    const targetCardAt = card(line, 1, [rel.tgtCard, rel.targetRole].filter(Boolean).join(' '))
    if (!sourceCardAt || !targetCardAt) return
    edges.push({ id: 'e_' + rel.id, source: rel.srcId, target: rel.tgtId, data: {
      sourceCard: rel.srcCard, targetCard: rel.tgtCard, sourceRole: rel.sourceRole,
      targetRole: rel.targetRole, sourceCardAt, targetCardAt, line,
    } })
  }
  return { boxes, edges }
}

/** Try orthogonal drawings of forests. Cycles, parallel edges and crowded candidates use ELK. */
export function compactChenLayout(config: DiagramConfig): DiagramConfig | undefined {
  const { nodes, edges } = config
  if (!canArrangeChen(config)) return
  const entities = nodes.filter(n => n.type === 'erEntity')
  if (entities.length < 3 || entities.length > 120) return
  const diamonds = nodes.filter(n => n.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map(d => ({ id: d.id, label: d.data.label })), edges)
  if (relations.length !== diamonds.length || edges.length !== 2 * diamonds.length) return
  const index = indexErDiamonds(diamonds)
  const byId = new Map(entities.map(e => [e.id, e]))
  const adj = new Map(entities.map(e => [e.id, [] as Link[]]))
  for (const relation of relations) {
    const a = byId.get(relation.srcId), b = byId.get(relation.tgtId)
    if (!a || !b || a === b) return
    adj.get(a.id)!.push({ other: b, relation })
    adj.get(b.id)!.push({ other: a, relation })
  }
  const parts = components(entities, adj)
  const singles = parts.filter(part => part.length === 1).flat()
  const trees = parts.filter(part => part.length > 1).map(part => {
    const hub = part.reduce((best, node) => adj.get(node.id)!.length > adj.get(best.id)!.length ? node : best)
    const links = adj.get(hub.id)!
    const tree = part.reduce((sum, n) => sum + adj.get(n.id)!.length, 0) === 2 * (part.length - 1)
    if (!tree || links.length > 12) return
    if (links.length <= 2) return (pitch: number) => chain(part, adj, pitch)
    if (links.length === part.length - 1) return (pitch: number, scale: number) => ring(hub, links, pitch, scale)
    return (pitch: number, scale: number) => layeredTree(part, adj, pitch, scale)
  })
  if (trees.some(t => !t) || !parts.some(part => part.length >= 3)) return
  for (const scale of [1, 1.2, 1.5, 2]) {
    const pitch = 182 * scale
    const blocks = trees.map(layout => layout!(pitch, scale))
    const result = pack(blocks, entities, singles)
    if (!result) return
    const routed = route(result.placed, result.borders, relations, index)
    if (!routed) continue
    return {
      nodes: nodes.map(node => {
        const box = routed.boxes.get(node.id)!
        const xy = node.type === 'erDiamond' ? center(box) : { x: box.x, y: box.y }
        return { ...node, data: { ...node.data, ...xy } }
      }),
      edges: routed.edges,
    }
  }
}
