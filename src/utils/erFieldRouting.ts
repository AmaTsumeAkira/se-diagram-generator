import type { AttributeOffset } from '../types/diagram'
import { diamondHalfWidth } from './erCompactLayout'
import type { Point } from './erPrimitives'
import type { ERRelationInput } from './erRouting'
import type { ErPlaced } from './erScene'

type Segment = [number[], number[]]
type Area = Point & { hw: number; hh: number }
type Ring = { a: number; b: number; hw: number; hh: number }
export const FIELD_RY = 15
export const LINK_RY = 18

/** Compact H-tree layout. Alternating the split axis leaves a clear path
 * to each child without giving every internal vertex its own column. */
export function treeCells(ids: string[], relations: ERRelationInput[]) {
  if (ids.length < 12 || relations.length !== ids.length - 1) return
  const children = new Map(ids.map(id => [id, [] as string[]]))
  const parents = new Set<string>()
  for (const { srcId, tgtId } of relations) {
    const branch = children.get(srcId)
    if (!branch || branch.length >= 2 || !children.has(tgtId) || parents.has(tgtId)) return
    parents.add(tgtId)
    branch.push(tgtId)
  }
  const root = ids.find(id => !parents.has(id))!
  const levels = [{ id: root, depth: 0 }]
  // Each child has exactly one parent. A separate cycle cannot be reached from root.
  for (const { id, depth } of levels) {
    for (const child of children.get(id)!.sort()) levels.push({ id: child, depth: depth + 1 })
  }
  const height = levels.at(-1)!.depth
  // Keep the existing arrangement for chains and sparse, unbalanced trees.
  if (levels.length !== ids.length || 2 ** height > ids.length) return
  const cells = new Map([[root, { x: 0, y: 0 }]])
  for (const { id, depth } of levels) {
    const p = cells.get(id)!, remaining = height - depth
    for (const [i, child] of children.get(id)!.entries()) {
      const step = (i ? 1 : -1) * 2 ** Math.floor((remaining - 1) / 2)
      cells.set(child, remaining % 2 ? { x: p.x, y: p.y + step } : { x: p.x + step, y: p.y })
    }
  }
  return cells
}

/** Reserve an ellipse around the entity. Adjacent boxes are disjoint if
 * their chord is longer than the box diagonal in normalized circle space. */
export function fieldRing(owner: ErPlaced, widths: number[], exits: number, scale = 1): Ring {
  if (!widths.length) return { a: 0, b: 0, hw: owner.w / 2, hh: owner.h / 2 }
  const rx = Math.max(...widths)
  const slots = Math.max(2, widths.length + (exits > 3 ? 1 : 0))
  // Keep a full orbit. The widest field only needs room beside its neighbours,
  // not a slot of the same width at every point around the ellipse.
  const pair = Math.max(...widths.map((r,i) => (r + widths[(i+1)%widths.length])/2))
  const aspect = Math.min(.82,Math.max(.54, Math.sqrt(FIELD_RY / pair)))
  const chord = Math.hypot(pair + 3, (FIELD_RY + 3) / aspect) / Math.sin(Math.PI / slots)
  const a = Math.ceil(scale * Math.max(owner.w / 2 + rx + 18, 76, chord, exits > 4 ? exits * 12 + rx : 0))
  const b = Math.ceil(Math.max(owner.h / 2 + FIELD_RY + 19, a * aspect))
  return { a, b, hw: a + rx, hh: b + FIELD_RY }
}

/** A pure hub-and-spoke schema has a crossing-free arrangement on one ellipse.
 * Keep the ring outside both the hub fields and the widest satellite. */
export function arrangeStar(pos: Map<string, ErPlaced>, units: Map<string, Ring>, relations: ERRelationInput[]) {
  const n = relations.length
  if (n < 5 || pos.size !== n + 1) return false
  const hub = [relations[0].srcId, relations[0].tgtId].find(id =>
    relations.every(r => (r.srcId === id) !== (r.tgtId === id)))
  if (!hub || !pos.has(hub) || new Set(relations.flatMap(r => [r.srcId, r.tgtId])).size !== pos.size) return false
  const leaves = [...pos.keys()].filter(id => id !== hub).sort()
  const radius = (axis: 'hw' | 'hh') => {
    const half = Math.max(...leaves.map(id => units.get(id)![axis]))
    return Math.ceil(Math.max(units.get(hub)![axis] + half + 38, (half + 14) / Math.sin(Math.PI / n)) * 1.36)
  }
  const rx = radius('hw'), ry = radius('hh')
  for (const [i, id] of [...leaves, hub].entries()) {
    const p = pos.get(id)!
    const angle = 2 * Math.PI * (i / n - 0.25)
    p.cx = id === hub ? 0 : Math.round(rx * Math.cos(angle))
    p.cy = id === hub ? 0 : Math.round(ry * Math.sin(angle))
    p.x = p.cx - p.w / 2
    p.y = p.cy - p.h / 2
  }
  return true
}

function border(p: ErPlaced, toward: Point) {
  const dx = toward.x - p.cx, dy = toward.y - p.cy
  const scale = Math.max(Math.abs(dx) / (p.w / 2), Math.abs(dy) / (p.h / 2))
  return scale ? [p.cx + dx / scale, p.cy + dy / scale] : [p.cx, p.y]
}

export function fieldLine(p: ErPlaced, field: Point & { rx: number }) {
  const dx = field.x - p.cx, dy = field.y - p.cy
  const length = Math.hypot(dx / field.rx, dy / FIELD_RY)
  const end = length ? [field.x - dx / length, field.y - dy / length] : [field.x, field.y]
  return [border(p, field), end]
}

// Segment vs axis-aligned box, including diagonals. The third separating
// axis is perpendicular to the line. No pixel sampling or slope division.
export function intersects([a, b]: Segment, box: Area, gap: number) {
  const hw = box.hw + gap, hh = box.hh + gap
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const x = box.x - a[0], y = box.y - a[1]
  return Math.abs(2 * x - dx) <= 2 * hw + Math.abs(dx) &&
    Math.abs(2 * y - dy) <= 2 * hh + Math.abs(dy) &&
    Math.abs(x * dy - y * dx) <= hw * Math.abs(dy) + hh * Math.abs(dx)
}

function overlaps(a: Area, b: Area, gap: number) {
  return Math.abs(a.x - b.x) < a.hw + b.hw + gap && Math.abs(a.y - b.y) < a.hh + b.hh + gap
}

// Scale the field to a unit circle and project its center onto the segment.
export function hitsEllipse([a, b]: Segment, e: Area, gap: number) {
  const w = e.hw + gap, h = e.hh + gap
  const x = (a[0] - e.x) / w, y = (a[1] - e.y) / h
  const dx = (b[0] - a[0]) / w, dy = (b[1] - a[1]) / h
  const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)))
  return (x + t * dx) ** 2 + (y + t * dy) ** 2 <= 1
}

function segments(points: number[][]): Segment[] {
  return points.slice(1).map((b, i) => [points[i], b])
}

// Keep multiplicities beside their own wire. Try the other side and short
// shifts along the same ray before resorting to displacement in page axes.
function cardAt([x, y]: number[], [tx, ty]: number[]) {
  const dist = Math.hypot(tx - x, ty - y) || 1
  const dx = (tx - x) / dist, dy = (ty - y) / dist
  const alts: [number, number][] = []
  for (const along of [20, 13, 31, 44, 56, 70, 84, 98]) {
    if (along > 20 && along > dist - 10) break
    for (const across of [14, -14, 20, -20]) {
      alts.push([x + along * dx + across * dy, y + along * dy - across * dx])
    }
  }
  const [xx, yy] = alts.shift()!
  return { x: xx, y: yy, alts }
}

type Link = { rel: ERRelationInput; offset: Point; hw: number; fraction: number }

export function connect(link: Link, pos: Map<string, ErPlaced>, move?: AttributeOffset) {
  const { rel, offset, hw, fraction } = link
  const a = pos.get(rel.srcId)!, b = pos.get(rel.tgtId)!
  const ox = offset.x + (move?.x ?? 0), oy = offset.y + (move?.y ?? 0)
  const diamond = { x: a.cx + (b.cx - a.cx) * fraction + ox, y: a.cy + (b.cy - a.cy) * fraction + oy, hw, hh: LINK_RY }
  let points: number[][]
  if (a === b) {
    // A self relation needs two independent rays, even when dragged.
    const k = Math.max(54, hw + 16) / (Math.hypot(ox, oy) || 1)
    const dx = oy * k, dy = ox || oy ? -ox * k : 54
    const left = { x: diamond.x + dx, y: diamond.y + dy }
    const right = { x: diamond.x - dx, y: diamond.y - dy }
    points = [border(a, left), [left.x, left.y], [right.x, right.y], border(b, right)]
  } else {
    const start = border(a, diamond), end = border(b, diamond)
    points = ox || oy ? [start, [diamond.x, diamond.y], end] : [start, end]
  }
  return { id: rel.id, points, diamond, srcCardAt: cardAt(points[0], points[1]), tgtCardAt: cardAt(points.at(-1)!, points.at(-2)!) }
}

/** Connect neighboring entities directly. For repeated keys, collinear
 * neighbors and blocked lines, choose one clear apex at the diamond. */
export function planLinks(pos: Map<string, ErPlaced>, units: Map<string, Ring>, relations: ERRelationInput[]) {
  const links: Link[] = []
  const taken: Area[] = []
  const lines: Segment[] = []
  const ports = new Map<string, number[][]>()
  const islands = [...pos].map(([id, p]) => ({ id, x: p.cx, y: p.cy, ...units.get(id)!,
    owner: { x: p.cx, y: p.cy, hw: p.w / 2, hh: p.h / 2 } }))
  const used = (id: string, point: number[]) => ports.get(id)?.some(p => Math.hypot(p[0] - point[0], p[1] - point[1]) < 3)
  for (const rel of relations) {
    const a = pos.get(rel.srcId), b = pos.get(rel.tgtId)
    if (!a || !b) continue
    const hw = diamondHalfWidth(rel.label)
    const dx = b.cx - a.cx, dy = b.cy - a.cy
    const length = Math.hypot(dx, dy) || 1
    // With different ring sizes, the center of the free gap can differ
    // significantly from the midpoint between the two entity rectangles.
    const extent = ({ hw, hh }: Ring) => 1 / Math.hypot(dx / hw, dy / hh)
    const fraction = a === b ? 0.5 : Math.max(0.15, Math.min(0.85,
      (1 + extent(units.get(rel.srcId)!) - extent(units.get(rel.tgtId)!)) / 2))
    const offsets: Point[] = []
    if (a === b) {
      const u = units.get(rel.srcId)!
      for (const k of [1, 1.5, 2]) for (const sign of [-1, 1]) {
        offsets.push({ x: 0, y: sign * (u.hh + 44) * k }, { x: sign * (u.hw + hw + 24) * k, y: 0 })
      }
    } else {
      offsets.push({ x: 0, y: 0 })
      const step = Math.max(64, 2 * hw + 12, length / 9)
      for (const k of [1, 2, 3, 4, 6, 8]) for (const side of [1, -1]) {
        offsets.push({ x: -dy / length * k * step * side, y: dx / length * k * step * side })
      }
    }
    let best = { rel, offset: offsets[0], hw, fraction }, least = Infinity
    // Move the apex along the line as well as across it when a diagonal
    // would pass through an unrelated entity, e.g. at a cycle closure.
    for (const at of a === b ? [fraction] : [fraction, 0.25, 0.75, 0.1, 0.9]) {
      for (const offset of offsets) {
        const candidate = { rel, offset, hw, fraction: at }
        const { points, diamond } = connect(candidate, pos)
        const parts = segments(points)
        let cost = 0
        if (used(rel.srcId, points[0]) || used(rel.tgtId, points.at(-1)!)) cost += 1e5
        for (const u of islands) {
          if (overlaps(u.owner, diamond, 8)) cost += 1e6
          if (u.id !== rel.srcId && u.id !== rel.tgtId) {
            if (overlaps(u, diamond, 5)) cost += 1e3
            if (parts.some(s => intersects(s, u.owner, 8))) cost += 1e6
            else if (parts.some(s => intersects(s, u, 4))) cost += 100
          }
        }
        if (taken.some(d => overlaps(d, diamond, 6))) cost += 1e4
        if (lines.some(s => intersects(s, diamond, 4)) || taken.some(d => parts.some(s => intersects(s, d, 4)))) cost += 500
        if (cost < least) { best = candidate; least = cost }
        if (!cost) break
      }
      if (!least) break
    }
    const { points, diamond } = connect(best, pos)
    ports.set(rel.srcId, [...(ports.get(rel.srcId) ?? []), points[0]])
    ports.set(rel.tgtId, [...(ports.get(rel.tgtId) ?? []), points.at(-1)!])
    lines.push(...segments(points))
    taken.push(diamond)
    links.push(best)
  }
  return links
}

/** Try regular angular spacing first, rotating the whole ring to open
 * corridors for relationships. Only skip slots when rotation isn't enough. */
export function arrangeFields(p: ErPlaced, ring: Ring, widths: number[], routes: ReturnType<typeof connect>[]) {
  const n = widths.length
  if (!n) return { spots: [] as Area[], crowded: false }
  const area = { x: p.cx, y: p.cy, hw: ring.hw, hh: ring.hh }
  const lines = routes.flatMap(r => segments(r.points)).filter(s => intersects(s, area, 6))
  const diamonds = routes.map(r => r.diamond).filter(d => overlaps(area, d, 6))
  const center = { x: p.cx, y: p.cy, hw: p.w / 2, hh: p.h / 2 }
  let best: Area[] = [], least = Infinity
  for (let slots = n; slots <= n + Math.min(12, lines.length * 2); slots++) {
    // Prefer symmetric gaps between adjacent fields over grazing the line.
    for (const phase of [0, 6, 3, 9, 2, 10, 4, 8, 1, 11, 5, 7]) {
      const spots: Area[] = []
      let cost = 0
      for (let i = 0; i < slots && spots.length < n; i++) {
        const angle = ((i + phase / 12) / slots - 0.25) * 2 * Math.PI
        const f = { x: Math.round(p.cx + ring.a * Math.cos(angle)), y: Math.round(p.cy + ring.b * Math.sin(angle)),
          hw: widths[spots.length], hh: FIELD_RY }
        const blocked = lines.some(s => hitsEllipse(s, f, 6))
        const overlap = overlaps(f, center, 8) || diamonds.some(d => overlaps(f, d, 5)) ||
          spots.some(other => overlaps(f, other, 4))
        if ((blocked || overlap) && slots - i > n - spots.length) continue
        if (blocked) cost++
        if (overlap) cost += 10000
        spots.push(f)
      }
      if (cost < least) { best = spots; least = cost }
      if (cost === 0) return { spots, crowded: false }
    }
  }
  // Dense cycles can occupy several sectors of an otherwise empty ring.
  // Move individual fields off the regular slots, keeping every spoke straight.
  if (n <= 32) {
    const origin = [p.cx, p.cy]
    for (const gap of [5, 2]) for (let phase = 0; phase < 12; phase++) {
      const spots: Area[] = []
      for (let i = 0; i < n; i++) {
        const desired = 2 * Math.PI * ((i + phase / 12) / n - 0.25)
        for (let trial = 0; trial < 96; trial++) {
          const angle = desired + Math.ceil(trial / 2) * (trial % 2 ? -1 : 1) * Math.PI / 48
          const f = { x: Math.round(p.cx + ring.a * Math.cos(angle)), y: Math.round(p.cy + ring.b * Math.sin(angle)),
            hw: widths[i], hh: FIELD_RY }
          const spoke: Segment = [origin, [f.x, f.y]]
          if (overlaps(f, center, 8) || lines.some(s => hitsEllipse(s, f, gap)) ||
            diamonds.some(d => overlaps(f, d, 4) || intersects(spoke, d, 2)) ||
            spots.some(o => overlaps(f, o, 4) || hitsEllipse(spoke, o, 2) || hitsEllipse([origin, [o.x, o.y]], f, 2))) continue
          spots.push(f)
          break
        }
        if (spots.length <= i) break
      }
      if (spots.length === n) return { spots, crowded: false }
    }
  }
  return { spots: best, crowded: true }
}
