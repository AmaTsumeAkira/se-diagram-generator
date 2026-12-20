import { diamondsByEdge } from './erRelationNormalize'
import type { DiagramConfig } from '../types/diagram'
import { estimateEntityWidth } from './erLayout'
import { hasOrthogonalAnchors } from './erRouting'

export interface ErLayoutQuality {
  violations: number
  indirectRelations: number
  shortSegments: number
  portCongestion: number
  crowdedLength: number
  crossings: number
  sharedLength: number
  bends: number
  length: number
  area: number
  cost: number
}
/** Compare complete layouts, independently of entity names or business roles. */
export function measureErLayout(config: DiagramConfig): ErLayoutQuality {
  const boxes = config.nodes.filter((node) => node.type === 'erEntity' || node.type === 'erDiamond').map((node) => {
    const diamond = node.type === 'erDiamond'
    const w = diamond ? 56 : estimateEntityWidth(String(node.data.label || ''), Number(node.data.fontSize) || 14)
    const h = diamond ? 32 : 44
    return { id: node.id, x: Number(node.data.x) - (diamond ? w / 2 : 0), y: Number(node.data.y) - (diamond ? h / 2 : 0), w, h }
  })
  const byEdge = diamondsByEdge(config.nodes)
  const byId = new Map(boxes.map((box) => [box.id, box]))
  let violations = 0, crossings = 0, sharedLength = 0, bends = 0, length = 0, shortSegments = 0, crowdedLength = 0
  const segments: { h: boolean; k: number; a: number; b: number; relation: number; step: number }[] = []
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j]
    if (Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y)) violations++
  }
  const fullSegments: typeof segments = []
  const ports = new Map<string, number>()
  config.edges.forEach((edge, relation) => {
    const source = byId.get(edge.source), target = byId.get(edge.target)
    const points = edge.data?.line as number[][] | undefined
    if (!source || !target || !points || !hasOrthogonalAnchors(points, source, target)) { violations++; return }
    for (const [id, point] of [[edge.source, points[0]], [edge.target, points[points.length - 1]]] as const) {
      const key = `${id}:${point[0]}:${point[1]}`
      ports.set(key, (ports.get(key) || 0) + 1)
    }
    if (edge.source === edge.target && Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]) < 1) violations++
    const ownDiamond = byEdge.get(edge.id)?.id
    const diamondBox = ownDiamond ? byId.get(ownDiamond) : undefined
    let previousDirection = ''
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      if (![...a, ...b].every(Number.isFinite)) { violations++; continue }
      const dx = b[0] - a[0], dy = b[1] - a[1]
      if (!dx && !dy) continue
      if (dx && dy) { violations++; continue }
      // The diamond covers its interior. Hidden half-segments and turns must
      // not penalize vertical relationships more than horizontal ones.
      if (diamondBox && [a, b].every((point) => point[0] >= diamondBox.x - 0.5 && point[0] <= diamondBox.x + diamondBox.w + 0.5 &&
        point[1] >= diamondBox.y - 0.5 && point[1] <= diamondBox.y + diamondBox.h + 0.5)) {
        previousDirection = ''
        continue
      }
      const direction = dx ? `x${Math.sign(dx)}` : `y${Math.sign(dy)}`
      if (previousDirection && direction !== previousDirection) {
        bends++
        if (direction[0] === previousDirection[0]) violations++
      }
      previousDirection = direction
      const h = !dy, k = h ? a[1] : a[0]
      let low = Math.min(h ? a[0] : a[1], h ? b[0] : b[1]), high = Math.max(h ? a[0] : a[1], h ? b[0] : b[1])
      length += high - low
      if (high - low < 20 && i > 1 && i < points.length - 1) shortSegments++
      for (const box of boxes) {
        if (box.id === ownDiamond) continue
        const hits = h ? k > box.y + 0.5 && k < box.y + box.h - 0.5 && high > box.x + 0.5 && low < box.x + box.w - 0.5
          : k > box.x + 0.5 && k < box.x + box.w - 0.5 && high > box.y + 0.5 && low < box.y + box.h - 0.5
        if (hits) violations++
      }
      fullSegments.push({ h, k, a: low, b: high, relation, step: i })
      // Shared midpoint stubs are unavoidable; only score overlap beyond 24px.
      if (i === 1) { if ((h ? dx : dy) > 0) low = Math.min(high, low + 24); else high = Math.max(low, high - 24) }
      if (i === points.length - 1) { if ((h ? dx : dy) > 0) high = Math.max(low, high - 24); else low = Math.min(high, low + 24) }
      if (high > low) segments.push({ h, k, a: low, b: high, relation, step: i })
    }
  })
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) {
    const a = segments[i], b = segments[j]
    if (a.relation === b.relation && Math.abs(a.step - b.step) <= 1) continue
    if (a.h === b.h) {
      const overlap = Math.max(0, Math.min(a.b, b.b) - Math.max(a.a, b.a))
      if (a.relation === b.relation && Math.abs(a.k - b.k) < 0.5 && overlap > 0.5) violations++
      if (Math.abs(a.k - b.k) < 0.5) sharedLength += overlap
      else if (Math.abs(a.k - b.k) < 20) crowdedLength += overlap
    }
  }
  // A crossing near a foreign entity is still a crossing. Stub trimming is
  // only appropriate for parallel overlaps, never for perpendicular crossings.
  for (let i = 0; i < fullSegments.length; i++) for (let j = i + 1; j < fullSegments.length; j++) {
    const a = fullSegments[i], b = fullSegments[j]
    if (a.h === b.h || a.relation === b.relation && Math.abs(a.step - b.step) <= 1) continue
    const h = a.h ? a : b, v = a.h ? b : a
    if (v.k > h.a + 0.5 && v.k < h.b - 0.5 && h.k > v.a + 0.5 && h.k < v.b - 0.5) {
      if (a.relation === b.relation) violations++
      else crossings++
    }
  }
  const width = boxes.length ? Math.max(...boxes.map(b=>b.x+b.w))-Math.min(...boxes.map(b=>b.x)) : 0
  const height = boxes.length ? Math.max(...boxes.map(b=>b.y+b.h))-Math.min(...boxes.map(b=>b.y)) : 0
  const area = width*height
  const excess = Math.max(0,Math.max(width,1.35*height)-1.22*Math.sqrt(area*1.35))
  let indirectRelations = 0
  for (const edge of config.edges) {
    if (edge.source === edge.target) continue
    const pair = config.edges.filter((other) => other.source === edge.source && other.target === edge.target || other.source === edge.target && other.target === edge.source)
    if (pair.length !== 1) continue
    const points = edge.data?.line as number[][] | undefined
    if (points?.length && !points.every((point) => Math.abs(point[0] - points[0][0]) < 0.5) && !points.every((point) => Math.abs(point[1] - points[0][1]) < 0.5)) indirectRelations++
  }
  const portCongestion = [...ports.values()].reduce((sum, count) => sum + Math.max(0, count - 1) ** 2, 0)
  return { violations, indirectRelations, portCongestion, shortSegments, crowdedLength, crossings, sharedLength, bends, length, area,
    cost: indirectRelations * 2000 + portCongestion * 120 + crossings * 10000 + sharedLength * 16 + crowdedLength * 5 + shortSegments * 35 + bends * 20 + length * 0.35 + Math.sqrt(area) * 0.1 + excess * .13 }
}
