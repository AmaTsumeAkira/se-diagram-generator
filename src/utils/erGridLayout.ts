import { ER_ENT_H } from './erLayout'
import type { ERRelationInput } from './erRouting'

type Box = { x: number; y: number; w: number; h: number }
type Link = { other: string; rel: ERRelationInput }
type Choice = { segments: Box[]; points: number[][]; score: number }
type Candidate = {
  boxes: Map<string, Box>
  lines: Map<string, number[][]>
  occupied: Box[]
  score: number
  crossings: number
}
export type GridChoice = Omit<Candidate, 'occupied' | 'score'>

const cx = (a: Box) => a.x + a.w / 2
const cy = (a: Box) => a.y + a.h / 2
const stepY = 184
const beamWidth = 64
const compareId = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1
const near = (a: Box, b: Box) =>
  a.x < b.x + b.w + 10 && b.x < a.x + a.w + 10 && a.y < b.y + b.h + 10 && b.y < a.y + a.h + 10
const segment = ([x, y]: number[], [u, v]: number[]): Box =>
  ({ x: Math.min(x, u), y: Math.min(y, v), w: Math.abs(u - x), h: Math.abs(v - y) })

/** Use at most two turns between distinct entities. A busy hub may use more than one vertical port. */
function choices(a: Box, b: Box, busyA: boolean, busyB: boolean, occupied: Box[]): Choice[] {
  const x = cx(a), y = cy(a), u = cx(b), v = cy(b)
  const dx = Math.sign(u - x), dy = Math.sign(v - y)
  const srcH = [x + dx * a.w / 2, y], tgtH = [u - dx * b.w / 2, v]
  const srcY = y + dy * a.h / 2, tgtY = v - dy * b.h / 2
  const out: Choice[] = []
  function offer(points: number[][], offset = 0) {
    const segments = points.slice(1).map((p, i) => segment(points[i], p))
    let score = (points.length - 2) * 20 + Math.abs(offset) / 10
    for (const s of segments) for (const o of occupied) {
      if (o === a || o === b || !near(s, o)) continue
      // Non-planar graphs require crossings. Keep them away from ports and bends.
      const [h, v] = s.h === 0 ? [s, o] : [o, s]
      if (h.h || v.w || v.x < h.x + 16 || v.x > h.x + h.w - 16 || h.y < v.y + 16 || h.y > v.y + v.h - 16) return
      score += 10000
    }
    out.push({ points, segments, score })
  }
  if (a === b) {
    // Self-references need two distinct perpendicular ports and room for both roles.
    for (const i of [-1, 1]) for (const j of [-1, 1]) {
      const edge = x + i * a.w / 2, outer = edge + i * 124
      const stem = x + i * 40, level = y + j * 106
      offer([[edge, y], [outer, y], [outer, level], [stem, level], [stem, y + j * a.h / 2]])
    }
  } else if (!dy) {
    offer([srcH, tgtH])
    if (!out.length) for (const sign of [1, -1]) {
      const y0 = y + sign * a.h / 2, y1 = y + sign * stepY / 2
      for (const off of [0, 40]) {
        const left = x + dx * (busyA ? off : 0), right = u - dx * (busyB ? off : 0)
        offer([[left, y0], [left, y1], [right, y1], [right, y0]], off)
      }
    }
  } else if (!dx) {
    offer([[x, srcY], [u, tgtY]])
    if (!out.length && (busyA || busyB)) for (const i of [-40, 40]) {
      offer([[x + i, srcY], [u + i, tgtY]], i)
    }
    if (!out.length) for (const sign of [1, -1]) {
      const x1 = x + sign * (Math.max(a.w, b.w) / 2 + 76)
      offer([[x + sign * a.w / 2, y], [x1, y], [x1, v], [u + sign * b.w / 2, v]])
    }
  } else {
    offer([srcH, [u, y], [u, tgtY]])
    offer([[x, srcY], [x, v], tgtH])
    if (busyA) {
      const p = x + dx * 40
      offer([[p, srcY], [p, v], tgtH], 40)
    }
    if (busyB) {
      const p = u - dx * 40
      offer([srcH, [p, y], [p, tgtY]], 40)
    }
    const mx = (srcH[0] + tgtH[0]) / 2, my = (srcY + tgtY) / 2
    offer([srcH, [mx, y], [mx, v], tgtH])
    offer([[x, srcY], [x, my], [u, my], [u, tgtY]])
  }
  return out
}

/**
 * A bounded beam search for small graphs. The most constrained vertex
 * goes first. Reserve both the new rectangle and every incident segment before
 * accepting the next vertex to exclude shared trunks and penalize crossings.
 */
export function* gridCandidates(widths: Map<string, number>, relations: ERRelationInput[], diamondWidth: number,
  allowMultigraph: boolean, neighborRadius: 1 | 2 = 1, preferStraight = false) {
  const adj = new Map([...widths.keys()].map(id => [id, [] as Link[]]))
  const loops = new Map<string, Link[]>()
  for (const rel of relations) {
    const a = adj.get(rel.srcId), b = adj.get(rel.tgtId)
    if (!a || !b) return
    if (!allowMultigraph && (a === b || a.some(l => l.other === rel.tgtId))) return
    if (a === b) loops.set(rel.srcId, [...(loops.get(rel.srcId) ?? []), { other: rel.srcId, rel }])
    else {
      a.push({ other: rel.tgtId, rel })
      b.push({ other: rel.srcId, rel })
    }
  }
  const degree = (id: string) => adj.get(id)!.length + (loops.get(id)?.length ?? 0) * 2
  const ids = [...adj.keys()].sort((a, b) => degree(b) - degree(a) || (preferStraight ? compareId(b, a) : compareId(a, b)))
  // Each box exposes three ports on its top and bottom and one at either end.
  if (degree(ids[0]) > 8) return
  const stepX = Math.max(...widths.values()) + diamondWidth + 96
  const pending = ids.filter(id => degree(id))
  if (pending.length < 3) return
  const processed = new Set<string>()
  let candidates: Candidate[] = [{ boxes: new Map(), lines: new Map(), occupied: [], score: 0, crossings: 0 }]
  while (pending.length) {
    const existing = (id: string) => adj.get(id)!.filter(l => processed.has(l.other))
    // Close cycles early, then prefer vertices that constrain the next placement.
    const priority = (id: string) => existing(id).length * 10 +
      adj.get(id)!.filter(l => !processed.has(l.other) && existing(l.other).length).length
    const id = pending.reduce((a, b) => priority(a) >= priority(b) ? a : b)
    const links = existing(id).sort((a, b) =>
      degree(b.other) - degree(a.other) || compareId(a.other, b.other) || compareId(a.rel.id, b.rel.id))
    // Leave multiple nontrivial connected components to the general packer.
    if (processed.size && !links.length) return
    const routes = [...(loops.get(id) ?? []), ...links]
    const next: Candidate[] = []
    for (const current of candidates) {
      const anchor = links.length ? current.boxes.get(links[0].other)! : undefined
      const range = !anchor ? 0 : links.length > 1 ? 2 : neighborRadius
      for (let dx = -range; dx <= range; dx++) for (let dy = -range; dy <= range; dy++) {
        const x = anchor ? cx(anchor) + dx * stepX : 0
        const y = anchor ? cy(anchor) + dy * stepY : 0
        const w = widths.get(id)!
        const box = { x: x - w / 2, y: y - ER_ENT_H / 2, w, h: ER_ENT_H }
        if (current.occupied.some(o => near(box, o))) continue
        const drawn = new Map<string, number[][]>()
        const occupied = [...current.occupied, box]
        let { score, crossings } = current
        for (const { other, rel } of routes) {
          const old = other === id ? box : current.boxes.get(other)!
          const [a, b] = rel.srcId === id ? [box, old] : [old, box]
          const options = choices(a, b, degree(rel.srcId) > 2, degree(rel.tgtId) > 2, occupied)
          if (!options.length) break
          const best = options.reduce((a, b) => a.score <= b.score ? a : b)
          crossings += Math.floor(best.score / 10000)
          score += best.score + 10 * (Math.abs(x - cx(old)) / stepX + Math.abs(y - cy(old)) / stepY)
          if (preferStraight && best.points.length > 2) score += 100
          occupied.push(...best.segments)
          drawn.set(rel.id, best.points)
        }
        if (drawn.size !== routes.length) continue
        next.push({ boxes: new Map(current.boxes).set(id, box), lines: new Map([...current.lines, ...drawn]), occupied, score, crossings })
      }
    }
    candidates = next.sort((a, b) => a.score - b.score).slice(0, preferStraight ? 24 : beamWidth)
    if (!candidates.length) return
    pending.splice(pending.indexOf(id), 1)
    processed.add(id)
  }
  for (const { boxes, lines, crossings } of candidates) {
    let x = Math.max(...[...boxes.values()].map(b => b.x + b.w)) + stepX
    for (const id of ids.filter(id => !degree(id))) {
      boxes.set(id, { x, y: 0, w: widths.get(id)!, h: ER_ENT_H })
      x += stepX
    }
    yield { boxes, lines, crossings }
  }
}

// The coordinate solver uses the same clearances and short routes as the grid solver.
export { choices, near, segment }
export type { Box, Choice }
