import { treeCells } from './erTreeGrid'
import { fitHubPorts, hubGrid } from './erHubLayout'
import { ER_ASPECT, erFootprint, erRows } from './erAspect'
import type { DiagramConfig } from '../types/diagram'
import { bounds, textWidth, erGroupBox } from './diagramGeometry'
import { ER_ENT_H, estimateEntityWidth } from './erLayout'
import { gridCandidates, type GridChoice } from './erGridLayout'
import { measureErLayout } from './erLayoutQuality'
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

/** Snake long chains down adjacent columns, keeping every relationship straight. */
function chain(nodes: Entity[], adj: Map<string, Link[]>, pitch: number, standalone: boolean) {
  const block: Block = new Map()
  const widest = Math.max(...nodes.map(width))
  const diamond = Math.max(...nodes.flatMap(n => adj.get(n.id)!.map(l => diamondHalfWidth(l.relation.label))))
  const stride = widest + (diamond * 2 + 56) * pitch / 148
  // Evaluate integral row counts: rounding column counts makes long chains
  // jump from landscape to portrait when one table is added.
  let rows = 1, best = Infinity
  for (let n = 1; n <= nodes.length; n++) {
    const cols = Math.ceil(nodes.length / n)
    const score = erFootprint((cols - 1) * stride + widest, (n - 1) * pitch + ER_ENT_H)
    if (score < best) { rows = n; best = score }
  }
  if (nodes.length === 2) rows = 1
  if (nodes.length === 3 && !standalone) rows = 3
  let next: Entity | undefined = nodes.find(node => adj.get(node.id)!.length === 1)
  while (next) {
    const id: string = next.id
    const col = Math.floor(block.size / rows)
    const row = block.size % rows
    block.set(id, centered(next, col * stride, (col % 2 ? rows - row - 1 : row) * pitch))
    next = adj.get(id)!.find(l => !block.has(l.other.id))?.other
  }
  return block
}

/** Surround the hub with two aligned rows and one neighbor on either side. */
function ring(hub: Entity, links: Link[], pitch: number, scale: number, narrow: boolean) {
  const ordered = [...links].sort((a, b) =>
    Number(a.relation.srcId === hub.id) - Number(b.relation.srcId === hub.id))
  const block: Block = new Map([[hub.id, centered(hub, 0, 0)]])
  const span = (node: Entity) => node.data.group
    ? erGroupBox([centered(node, 0, 0)], node.data.group).w : width(node)
  const side = ({ other: leaf, relation }: Link, sign: number) => {
    const room = Math.max(52, (span(leaf) - width(leaf)) / 2 + 24)
    const x = (width(hub) + span(leaf)) / 2 + (2 * diamondHalfWidth(relation.label) + room) * scale
    block.set(leaf.id, centered(leaf, sign * x, 0))
  }
  const row = (leaves: Link[], sign: number) => {
    const count = leaves.length
    // For a pair, keep the inner edges close enough to project onto the hub even with unequal labels.
    const gap = count === 3 ? 14 : 18
    const frameGap = leaves.some(l => l.other.data.group) ? 20 : 0
    const y = sign * (pitch + (frameGap + Math.max(0, count - 2) * 30) * scale)
    const step = Math.max(...leaves.map(l => span(l.other))) + gap
    leaves.forEach(({ other }, i) => {
      const x = (i - (count - 1) / 2) * (count === 2 ? span(other) + gap : step)
      block.set(other.id, centered(other, x, y))
    })
  }
  if (ordered.length === 3) {
    ordered.sort((a, b) => Number(!!a.other.data.group) - Number(!!b.other.data.group))
    if (narrow) {
      // A fork makes room for neighbouring components. Enter a group from
      // below to leave its heading clear, with two leaves on the other side.
      row([ordered[2]], -1)
      row(ordered.slice(0, 2), 1)
    } else {
      row([ordered[0]], -1)
      row([ordered[1]], 1)
      side(ordered[2], 1)
    }
  } else if (narrow && ordered.length <= 6 && !ordered.some(l => l.other.data.group)) {
    const upper = Math.ceil(ordered.length / 2)
    row(ordered.slice(0, upper), -1)
    row(ordered.slice(upper).reverse(), 1)
  } else {
    const upper = Math.ceil((ordered.length - 2) / 2)
    row(ordered.slice(0, upper), -1)
    side(ordered[upper], 1)
    row(ordered.slice(upper + 1, -1).reverse(), 1)
    side(ordered[ordered.length - 1], -1)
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
    const sign = anchor && origin.y < 0 ? -1 : 1
    let offset = 1
    const colWidth = Math.max(...members.map(width)) + 40
    const cols = Math.ceil(Math.sqrt(members.length))
    for (const [i, e] of members.entries()) {
      if (block.has(e.id)) continue
      const x = anchor ? origin.x : i % cols * colWidth
      const y = anchor ? origin.y + sign * offset++ * 70 : Math.floor(i / cols) * 70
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
      // A wide, short module fits beside the narrow column and leaves
      // the same free corner as an attached module.
      const beside = columns.length === 2 && col === columns[0] && extra.w > col.w &&
        extra.h < col.h && frames.has(extra.block) && !frames.has(col.block)
      const combined = beside ? col.h : col.h + 28 + extra.h
      if (combined > Math.max(...columns.map(c => c.h)) * 1.55) break
      const dx = col.x + (beside ? col.w + 48 : (col.w - extra.w) / 2) - extra.x
      const dy = col.y + (beside ? (col.h - extra.h) / 2 : col.h + 28) - extra.y
      if (beside) frames.set(col.block, [{ x: extra.x + dx, y: extra.y + dy, w: extra.w, h: extra.h }])
      for (const [id, box] of extra.block) col.block.set(id, { ...box, x: box.x + dx, y: box.y + dy })
      col.x = Math.min(col.x, extra.x + dx)
      col.w = Math.max(col.w, extra.x + dx + extra.w - col.x)
      col.h = combined
      parts.splice(blocks.length, 1)
    }
  }
  const placed: Block = new Map()
  const { offsets, score } = erRows(parts, 24)
  // A linked module on the side of a column leaves the corner above it
  // free. Slip a second component into that corner, including its full
  // bounding box, without moving the connected entities within either.
  if (parts.length === 2 && blocks.length === 2 && !frames.has(parts[1].block)) {
    const [a, b] = parts
    for (const frame of frames.get(a.block) ?? []) {
      const outside = [...a.block.values()].filter(box => !overlaps(frame, box, 0))
      if (!outside.length) continue
      let x = Math.max(...outside.map(box => box.x + box.w)) - a.x + 24
      const y = frame.y - a.y - 24 - b.h
      if (x >= frame.x - a.x || y > 0) continue
      // Let the overhanging leaf share horizontal space with a lower
      // column, while keeping both components ordered and clear.
      const tight = Math.ceil(Math.max(x / 2, ER_ASPECT * (a.h - y) - b.w))
      if (tight < x && ![...b.block.values()].some(box => overlaps(
        { ...box, x: box.x - b.x + tight, y: box.y - b.y + y },
        { x: 0, y: 0, w: x - 24, h: a.h }, 20
      ))) x = tight
      if (erFootprint(Math.max(a.w, x + b.w), a.h - y) >= score) continue
      offsets[0] = { x: 0, y: -y }
      offsets[1] = { x, y: 0 }
      break
    }
  }
  for (const [i, part] of parts.entries()) {
    const dx = 60 + offsets[i].x - part.x
    const dy = 60 + offsets[i].y - part.y
    for (const [id, box] of part.block) placed.set(id, { ...box, x: box.x + dx, y: box.y + dy })
  }
  const borders: Box[] = []
  for (const [title, members] of groups) {
    const { x, y, w, h } = erGroupBox(members.map(n => placed.get(n.id)!), title)
    borders.push({ x, y, w, h: 24 }, { x, y: y + h, w, h: 1 }, { x, y, w: 1, h }, { x: x + w, y, w: 1, h })
  }
  return { placed, borders }
}

/** Distribute vertical links in target order so that adjacent branches never need to cross. */
export function orthogonalLines(placed: Block, relations: ERRelationInput[]) {
  const lines = new Map<string, number[][]>()
  const faces = new Map<Box, { up: Box[]; down: Box[] }>()
  const face = (a: Box, b: Box) => {
    if (!faces.has(a)) faces.set(a, { up: [], down: [] })
    return center(b).y < center(a).y ? faces.get(a)!.up : faces.get(a)!.down
  }
  for (const rel of relations) {
    const a = placed.get(rel.srcId)!, b = placed.get(rel.tgtId)!
    if (center(a).y === center(b).y) {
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
    return { x, y: center(b).y < center(a).y ? a.y : a.y + a.h, rank: Math.min(i, row.length - 1 - i), count: row.length }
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

export function routedDiagram(nodes: Entity[], placed: Block, borders: Box[], relations: ERRelationInput[],
  diamonds: Map<string, Entity>, gridLines?: Map<string, number[][]>): DiagramConfig | undefined {
  const lines = gridLines ?? orthogonalLines(placed, relations)
  const boxes = new Map(placed)
  const degree = new Map<string, number>()
  for (const { srcId, tgtId } of relations) {
    degree.set(srcId, (degree.get(srcId) ?? 0) + 1)
    degree.set(tgtId, (degree.get(tgtId) ?? 0) + 1)
  }
  const links: { rel: ERRelationInput; line: number[][]; diamond: Entity; dense: boolean }[] = []
  for (const rel of relations) {
    const line = lines.get(rel.id)!
    // On wide fans the horizontal tiers can be very close together. Keep all
    // diamonds on the clear terminal legs, in a row near their respective leaves.
    const src = degree.get(rel.srcId)!, tgt = degree.get(rel.tgtId)!
    const fan = !gridLines && Math.max(src, tgt) > 6 && Math.min(src, tgt) === 1 && line[0][0] === line[1][0]
    const [a, b] = src === 1 ? line : [line.at(-1)!, line.at(-2)!]
    const preferred = fan ? { x: a[0], y: a[1] + Math.sign(b[1] - a[1]) * 69 } : undefined
    const diamond = diamonds.get(rel.id)!
    const hw = diamondHalfWidth(rel.label)
    const at = ({ x, y }: { x: number; y: number }) => ({ x: x - hw, y: y - 16, w: hw * 2, h: 32 })
    const candidates = [at(diamondOnPath(line, preferred))]
    for (let i = 1; i < line.length; i++) {
      const [x, y] = line[i - 1], [u, v] = line[i]
      const gap = y === v ? hw + 42 : 58
      const length = Math.abs(x - u) + Math.abs(y - v)
      if (length < 2 * gap) continue
      for (const t of [0.5, gap / length, 1 - gap / length]) {
        candidates.push(at({ x: x + t * (u - x), y: y + t * (v - y) }))
      }
    }
    const position = candidates.find(box =>
      ![...boxes.values()].some(b => overlaps(b, box, 10)) &&
      ![...lines.values()].some(path => path !== line && hits(path, box, 5)))
    if (!position) return
    boxes.set(diamond.id, position)
    links.push({ rel, line, diamond, dense: fan && Math.max(src, tgt) > 12 })
  }
  if (nodes.some(node => !boxes.has(node.id))) return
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
  const card = (line: number[][], end: number, text: string, dense: boolean) => {
    // In a crowded bundle, label the hub side just beyond the leaf diamond.
    if (dense) end = 1 - end
    const i = end ? line.length - 1 : 0
    const [x, y] = line[i], [tx, ty] = line[end ? i - 1 : 1]
    const len = Math.hypot(tx - x, ty - y)
    const dx = (tx - x) / len, dy = (ty - y) / len
    const w = textWidth(text, 14) + 4
    const inward = line.length === 4 && line[0][1] === line[3][1] && !dx
    const side = inward ? Math.sign(dy * (line[end ? 0 : 3][0] - x)) : Math.sign(dx || dy)
    const clearance = Math.max(24, w / 2 + 6)
    for (const along of dense ? [106, 116] : gridLines ? [22, 32, 42, 52] : [20, 16, 14, 32, 42, 52]) {
      if (along > len - 10) break
      for (const normal of [side * 14, -side * 14, side * clearance, -side * clearance]) {
        const p = { x: x + dx * along + dy * normal, y: y + dy * along - dx * normal }
        const label = { x: p.x - w / 2, y: p.y - 9, w, h: 18 }
        if (obstacles.some(b => overlaps(label, b, 3)) || links.some(l => hits(l.line, label, 1))) continue
        obstacles.push(label)
        return p
      }
    }
  }
  const edges: DiagramConfig['edges'] = []
  for (const { rel, line, dense } of links) {
    const sourceCardAt = card(line, 0, [rel.srcCard, rel.sourceRole].filter(Boolean).join(' '), dense && degree.get(rel.srcId)! > 1)
    const targetCardAt = card(line, 1, [rel.tgtCard, rel.targetRole].filter(Boolean).join(' '), dense && degree.get(rel.tgtId)! > 1)
    if (!sourceCardAt || !targetCardAt) return
    edges.push({ id: 'e_' + rel.id, source: rel.srcId, target: rel.tgtId, data: {
      sourceCard: rel.srcCard, targetCard: rel.tgtCard, sourceRole: rel.sourceRole,
      targetRole: rel.targetRole, sourceCardAt, targetCardAt, line,
    } })
  }
  return {
    nodes: nodes.map(node => {
      const box = boxes.get(node.id)!
      const xy = node.type === 'erDiamond' ? center(box) : { x: box.x, y: box.y }
      return { ...node, data: { ...node.data, ...xy } }
    }),
    edges,
  }
}

export type GridRefiner = (
  baseline: DiagramConfig, first: GridChoice, remaining: Iterable<GridChoice>,
  place: (candidate: GridChoice) => DiagramConfig | undefined,
) => DiagramConfig | undefined

/** Use the same validation and label placement for grid and forest candidates. */
export function gridChenLayout({ nodes, edges }: DiagramConfig, allowMultigraph = false, refine?: GridRefiner) {
  const entities = nodes.filter(n => n.type === 'erEntity')
  if (entities.length < 3 || entities.length > 28 || entities.some(n => n.data.group)) return
  const diamonds = nodes.filter(n => n.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map(d => ({ id: d.id, label: d.data.label })), edges)
  if (relations.length !== diamonds.length || edges.length !== 2 * diamonds.length) return
  const index = indexErDiamonds(diamonds)
  const widths = new Map(entities.map(n => [n.id, width(n)]))
  const widest = Math.max(28, ...relations.map(r => diamondHalfWidth(r.label)))
  // Long labels can block a later cycle closure. Retry with more space only
  // for small worker layouts when the compact search has exhausted its options.
  const radii = !allowMultigraph && entities.length <= 16 ? [1, 2] as const : [1] as const
  const place = ({ boxes, lines }: GridChoice) => routedDiagram(nodes, boxes, [], relations, index, lines)
  for (const radius of radii) {
    const choices = gridCandidates(widths, relations, widest * 2, allowMultigraph, radius)
    for (const candidate of choices) {
      const result = place(candidate)
      if (!result) continue
      if (refine) {
        function* alternatives() {
          yield* choices
          if (entities.length <= 16 && radius === 1) yield* gridCandidates(widths, relations, widest * 2, allowMultigraph, radius, true)
        }
        try {
          return refine(result, candidate, alternatives(), place) ?? result
        } catch { /* An optional ranking failure must not discard a valid drawing. */ }
      }
      return result
    }
  }
}

/** Keep nearby branches on the same axis, including pairs of parallel relations.
 * Test the completed drawing with actual diamond widths and role labels. */
export function directBranches(nodes: Entity[], entities: Entity[], relations: ERRelationInput[], index: Map<string, Entity>,
  placed?: Block) {
  if (entities.length > 28 || entities.some(n => n.data.group)) return
  const span = Math.max(28, ...relations.map(r => diamondHalfWidth(r.label))) * 2 + 68
  const layout = hubGrid(new Map(entities.map(n => [n.id, width(n)])), relations, span)
  if (!layout || (placed && !fitHubPorts(layout, placed, relations))) return
  const sized = nodes.map(n => {
    const box = layout.boxes.get(n.id)
    return box && box.w > width(n) ? { ...n, data: { ...n.data, nodeW: box.w } } : n
  })
  const candidate = routedDiagram(sized, layout.boxes, [], relations, index, layout.lines)
  if (!candidate) return
  const q = measureErLayout(candidate)
  if (!q.violations && !q.crossings && !q.portCongestion && !q.sharedLength && !q.crowdedLength) return candidate
}

export function hubChenLayout(input: DiagramConfig) {
  const { nodes, edges } = input
  const entities = nodes.filter(n => n.type === 'erEntity')
  if (entities.length < 4 || entities.length > 28 || !canArrangeChen(input)) return
  const diamonds = nodes.filter(n => n.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map(d => ({ id: d.id, label: d.data.label })), edges)
  if (relations.length !== diamonds.length || edges.length !== 2 * diamonds.length) return
  return directBranches(nodes, entities, relations, indexErDiamonds(diamonds))
}

/** Try forests and small multigraphs synchronously. Hand harder cases to the layout worker. */
export function compactChenLayout(config: DiagramConfig, centerId?: string): DiagramConfig | undefined {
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
  let multigraph = false
  for (const relation of relations) {
    const a = byId.get(relation.srcId), b = byId.get(relation.tgtId)
    if (!a || !b) return
    if (a === b || adj.get(a.id)!.some(link => link.other === b)) multigraph = true
    adj.get(a.id)!.push({ other: b, relation })
    adj.get(b.id)!.push({ other: a, relation })
  }
  if (multigraph) {
    // Four midpoint ports suffice on low-degree graphs. Where sharing would
    // be unavoidable, try separated ports within the synchronous search budget.
    if (!centerId && entities.length <= 12 && entities.some(e => adj.get(e.id)!.length > 4)) {
      return directBranches(nodes, entities, relations, index) ?? gridChenLayout(config, true)
    }
    return
  }
  const parts = components(entities, adj)
  const singles = parts.filter(part => part.length === 1).flat()
  // Only pin a compact layout if the requested entity really is its component's
  // center. A peripheral selection needs the free-placement algorithm.
  if (centerId && (adj.get(centerId)?.length ?? 0) < 2) return
  const trees = parts.filter(part => part.length > 1).map(part => {
    const hub = part.reduce((best, node) => adj.get(node.id)!.length > adj.get(best.id)!.length ? node : best)
    const links = adj.get(hub.id)!
    const tree = part.reduce((sum, n) => sum + adj.get(n.id)!.length, 0) === 2 * (part.length - 1)
    if (!tree) return
    if (centerId && part.some(n => n.id === centerId) &&
        (hub.id !== centerId || links.length !== part.length - 1)) return
    if (links.length <= 2) return (pitch: number) => chain(part, adj, pitch, parts.length === 1)
    if (links.length === part.length - 1) return (pitch: number, scale: number, narrow: boolean) => ring(hub, links, pitch, scale, narrow)
    const cells = parts.length === 1 && treeCells(part.map(n => n.id), relations)
    if (cells) {
      const stride = Math.max(...part.map(width)) + 2 * Math.max(...relations.map(r => diamondHalfWidth(r.label))) + 56
      return (pitch: number, scale: number) => {
        const dx = stride * scale, dy = Math.max(pitch, dx / ER_ASPECT)
        return new Map(part.map(n => {
          const p = cells.get(n.id)!
          return [n.id, centered(n, p.x * dx, p.y * dy)]
        }))
      }
    }
    return (pitch: number, scale: number) => layeredTree(part, adj, pitch, scale)
  })
  if (trees.some(t => !t) || !parts.some(part => part.length >= 3)) return
  if (!centerId && parts.some(part => {
    const degree = Math.max(...part.map(e => adj.get(e.id)!.length))
    return degree > 6 || (degree >= 3 && degree < part.length - 1)
  })) {
    const straight = directBranches(nodes, entities, relations, index)
    if (straight) return straight
  }
  // Try a narrower fan when several trees must share one page. Retain
  // the original arrangement whenever its fit or routing is better.
  let best: DiagramConfig | undefined, lowest = Infinity, elongated = false
  const grouped = trees.length > 1 && entities.some(e => e.data.group)
  for (const narrow of trees.length > 1 && !grouped ? [false, true] : [false]) {
    for (const scale of [1, 1.12, 1.32, 1.58, 1.96, 2.5]) {
      const pitch = (grouped ? 136 : 148) * scale
      const blocks = trees.map(layout => layout!(pitch, scale, narrow))
        .sort((a, b) => bounds([...a.values()]).w - bounds([...b.values()]).w)
      const result = pack(blocks, entities, singles)
      if (!result) break
      const routed = routedDiagram(nodes, result.placed, result.borders, relations, index)
      if (!routed) continue
      const { w, h } = bounds([...result.placed.values(), ...result.borders])
      const score = erFootprint(w, h)
      if (score < lowest) {
        best = routed
        lowest = score
        elongated = w > h * 2 || h > w * 1.2
      }
      break
    }
  }
  // A layered tree with multiple hubs can spread every leaf along one
  // row. Try a bounded orthogonal grid before accepting such a strip.
  if (elongated && !centerId && parts.length === 1 && entities.length <= 16 &&
      entities.filter(e => adj.get(e.id)!.length >= 3).length > 1) {
    const grid = gridChenLayout(config, true)
    if (grid) {
      const { w, h } = bounds(grid.nodes.filter(n => n.type === 'erEntity').map(n => ({
        x: n.data.x!, y: n.data.y!, w: width(n), h: ER_ENT_H,
      })))
      const q = measureErLayout(grid)
      if (!q.violations && !q.sharedLength && !q.portCongestion && !q.crossings && erFootprint(w, h) < lowest) return grid
    }
  }
  return best
}
