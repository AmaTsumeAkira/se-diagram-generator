import type { DiagramConfig } from '../../types/diagram'
import { routedDiagram, diamondHalfWidth } from '../erCompactLayout'
import { choices, near, segment, type Box } from '../erGridLayout'
import { estimateEntityWidth, ER_ENT_H } from '../erLayout'
import { measureErLayout, type ErLayoutQuality } from '../erLayoutQuality'
import { canArrangeChen } from '../erPlacement'
import { indexErDiamonds } from '../erRelationNormalize'
import { collectERRelations, type ERRelationInput } from '../erRouting'

export type LayoutResult = { q: ErLayoutQuality; result: DiagramConfig }
export type LayoutGraph = NonNullable<ReturnType<typeof buildGraph>>

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

// Refine equal-degree vertices by their neighbors' ranks. Only truly tied
// classes need a final ID tie-breaker. A loop contributes two incident ends.
function structuralRanks(ids: string[], links: ERRelationInput[]) {
  const neighbors = new Map(ids.map((id) => [id, [] as string[]]))
  for (const { srcId, tgtId } of links) {
    neighbors.get(srcId)!.push(tgtId)
    neighbors.get(tgtId)!.push(srcId)
  }
  let rank = new Map(ids.map((id) => [id, neighbors.get(id)!.length]))
  for (let round = 0; round < ids.length; round++) {
    const keys = ids.map((id) =>
      [
        rank.get(id)!,
        ...neighbors
          .get(id)!
          .map((j) => rank.get(j)!)
          .sort((a, b) => b - a),
      ]
        .map((n) => String(n).padStart(3, '0'))
        .join(','),
    )
    const classes = [...new Set(keys)].sort()
    const count = new Set(rank.values()).size
    rank = new Map(ids.map((id, i) => [id, classes.indexOf(keys[i])]))
    if (classes.length === ids.length) break
    if (classes.length === count) {
      // Individualize one tied branch, then propagate the choice down its
      // descendants instead of independently sorting every level by name.
      const tied = classes.findLast((key) => keys.indexOf(key) !== keys.lastIndexOf(key))!
      const first = ids.filter((_, i) => keys[i] === tied).sort()[0]
      rank = new Map(ids.map((id) => [id, rank.get(id)! * 2 + Number(id === first)]))
    }
  }
  return rank
}

// The checkpoint consumes a simple graph. A loop adds no new neighbor and
// parallel relations share the same pair of entities. Keep them for routing.
export function buildGraph(input: DiagramConfig, structural = false) {
  // Node indices are model features, and edge order breaks ties in the router.
  // Both must be independent of the order of CREATE TABLE statements.
  const ent = input.nodes.filter((n) => n.type === 'erEntity'),
    diam = input.nodes.filter((n) => n.type === 'erDiamond')
  const n = ent.length
  if (
    n < 5 ||
    n > 28 ||
    n + diam.length !== input.nodes.length ||
    ent.some((e) => e.data.group) ||
    !canArrangeChen(input)
  )
    return
  const index = indexErDiamonds(diam)
  const { relations } = collectERRelations(
    diam.map((d) => ({ id: d.id, label: d.data.label })),
    input.edges,
  )
  if (relations.length !== diam.length || input.edges.length !== 2 * relations.length) return
  const entityIds = new Set(ent.map((n) => n.id))
  if (relations.some((r) => !entityIds.has(r.srcId) || !entityIds.has(r.tgtId))) return
  const rels: typeof relations = [],
    extra: typeof relations = []
  const pairs = new Set<string>()
  for (const rel of relations.slice().sort(byId)) {
    const pair = JSON.stringify([rel.srcId, rel.tgtId].sort())
    if (rel.srcId === rel.tgtId || pairs.has(pair)) extra.push(rel)
    else {
      pairs.add(pair)
      rels.push(rel)
    }
  }
  // Use the same degree-first convention as the original grid search.
  const counts = new Map<string, number>()
  for (const { srcId, tgtId } of rels) {
    counts.set(srcId, (counts.get(srcId) ?? 0) + 1)
    counts.set(tgtId, (counts.get(tgtId) ?? 0) + 1)
  }
  const ranks = structural || extra.length ? structuralRanks([...entityIds], relations) : counts
  ent.sort(
    (a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || ranks.get(b.id)! - ranks.get(a.id)! || byId(a, b),
  )
  const ids = ent.map((e) => e.id)
  if (structural || extra.length) {
    const key = (r: ERRelationInput) => {
      const a = ids.indexOf(r.srcId),
        b = ids.indexOf(r.tgtId)
      return Math.min(a, b) * n + Math.max(a, b)
    }
    rels.sort((a, b) => key(a) - key(b))
    extra.sort((a, b) => key(a) - key(b))
  }
  const w = ent.map((e) => estimateEntityWidth(e.data.label, e.data.fontSize)),
    h = ER_ENT_H
  const edges = rels.map((r) => [ids.indexOf(r.srcId), ids.indexOf(r.tgtId)]),
    m = edges.length
  if (m < n - 1) return
  const adj: number[][] = ids.map(() => []),
    inc: number[][] = ids.map(() => [])
  for (const [k, [i, j]] of edges.entries()) {
    if (i < 0 || j < 0) return
    adj[i].push(j)
    adj[j].push(i)
    inc[i].push(k)
    inc[j].push(k)
  }
  const degree = adj.map((a) => a.length)
  if (Math.max(...degree) > 8) return
  const dh = rels.map((r) => diamondHalfWidth(r.label))
  const maxW = Math.max(...w),
    maxD = Math.max(28, ...dh)
  const sx = maxW + 2 * maxD + 96,
    sy = 184
  // Distances, cyclic blocks and bridges are independent of any layout.
  const dist = adj.map((_, i) => {
    const q = [i],
      d = Array<number>(n).fill(99)
    d[i] = 0
    for (let p = 0; p < q.length; p++)
      for (const u of adj[q[p]])
        if (d[u] === 99) {
          q.push(u)
          d[u] = d[q[p]] + 1
        }
    return d
  })
  const central = dist.map((d) => d.reduce((x, y) => x + y, 0) / n)
  const depth = Array<number>(n).fill(-1),
    low = depth.slice(),
    bridge = Array<number>(m).fill(0)
  let counter = 0
  function visit(i: number, prev: number) {
    depth[i] = low[i] = counter++
    for (const k of inc[i]) {
      if (k === prev) continue
      const [u, v] = edges[k],
        j = u === i ? v : u
      if (depth[j] === -1) {
        visit(j, k)
        low[i] = Math.min(low[i], low[j])
        if (low[j] > depth[i]) bridge[k] = 1
      } else low[i] = Math.min(low[i], depth[j])
    }
  }
  visit(0, -1)
  if (counter !== n) return
  const block = Array<number>(n).fill(-1),
    blockSizes: number[] = []
  for (let i = 0; i < n; i++)
    if (block[i] < 0) {
      const at = blockSizes.length,
        q = [i]
      block[i] = at
      for (let p = 0; p < q.length; p++)
        for (const k of inc[q[p]])
          if (!bridge[k]) {
            const [u, v] = edges[k],
              j = u === q[p] ? v : u
            if (block[j] === -1) {
              block[j] = at
              q.push(j)
            }
          }
      blockSizes.push(q.length)
    }
  const order = Array.from({ length: n }, (_, i) => i)
  const all = [...rels, ...extra]
  const originalOrder = relations.map((relation) => all.indexOf(relation))
  const place = (boxes: Box[], lines: number[][][]): LayoutResult | undefined => {
    const placed = new Map(ids.map((id, i) => [id, boxes[i]]))
    const routes = new Map(rels.map((r, k) => [r.id, lines[k]]))
    if (extra.length) {
      const occupied = boxes.slice()
      for (const line of lines) {
        for (let i = 1; i < line.length; i++) occupied.push(segment(line[i - 1], line[i]))
      }
      for (const rel of extra) {
        const a = placed.get(rel.srcId),
          b = placed.get(rel.tgtId)
        if (!a || !b) return
        const options = choices(a, b, true, true, occupied)
        if (a === b) {
          for (const side of [-1, 1]) {
            const x = a.x + a.w / 2,
              y = side < 0 ? a.y : a.y + a.h
            const path = [
              [x - 48, y],
              [x - 48, y + 78 * side],
              [x + 48, y + 78 * side],
              [x + 48, y],
            ]
            const spans = path.slice(1).map((p, i) => segment(path[i], p))
            if (spans.every((s) => !occupied.some((o) => o !== a && near(s, o)))) {
              options.push({ points: path, segments: spans, score: 0 })
            }
          }
        }
        const best = options.sort((u, v) => u.score - v.score)[0]
        if (!best) return
        routes.set(rel.id, best.points)
        occupied.push(...best.segments)
      }
    }
    const result = routedDiagram(input.nodes, placed, [], all, index, routes)
    if (!result) return
    const q = measureErLayout(result)
    if (q.violations || q.portCongestion || q.sharedLength || q.crowdedLength || q.shortSegments) return
    result.edges = originalOrder.map((i) => result.edges[i])
    return { q, result }
  }

  return {
    n,
    m,
    w,
    h,
    sx,
    sy,
    adj,
    inc,
    degree,
    central,
    edges,
    dh,
    dist,
    block,
    blockSizes,
    order,
    place,
    projected: extra.length > 0,
  }
}
export function rect(g: LayoutGraph, i: number, x: number, y: number): Box {
  return { x: x - g.w[i] / 2, y: y - g.h / 2, w: g.w[i], h: g.h }
}
