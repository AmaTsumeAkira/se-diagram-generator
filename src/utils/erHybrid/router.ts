import { choices, near, segment, type Box, type Choice } from '../erGridLayout'
import { rect, type LayoutGraph } from './graph'
const center = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2]
function ports(b: Box, d: number, used: Set<string>) {
  const [x, y] = center(b)
  const off = Math.min(40, b.w / 2 - 11)
  const p = [
    [x - b.w / 2, y, -1, 0],
    [x + b.w / 2, y, 1, 0],
  ]
  for (const dy of [1, -1]) for (const t of d > 2 ? [0, -off, off] : [0]) p.push([x + t, y + (dy * b.h) / 2, 0, dy])
  return p.filter((a) => !used.has(a[0] + ',' + a[1]))
}
function collision(s: Box, occ: Box[]) {
  let crosses = 0
  for (const z of occ) {
    if (s.x >= z.x + z.w + 20 || z.x >= s.x + s.w + 20 || s.y >= z.y + z.h + 20 || z.y >= s.y + s.h + 20) continue
    if (z.w && z.h) {
      if (near(s, z)) return -1
      continue
    }
    if (Boolean(s.w) === Boolean(z.w)) return -1
    const h = s.w ? s : z,
      v = s.w ? z : s
    if (v.x < h.x + 16 || v.x > h.x + h.w - 16 || h.y < v.y + 16 || h.y > v.y + v.h - 16) {
      if (near(s, z)) return -1
    } else crosses++
  }
  return crosses
}
// Enumerate open lanes just outside each endpoint. Allow a third and fourth
// turn only if the short path family cannot leave both endpoint ports free.
function detour(
  a: Box,
  b: Box,
  d1: number,
  d2: number,
  occupied: Box[],
  used: Set<string>,
  sx: number,
  sy: number,
  level: number,
): Choice | null {
  const pa = ports(a, d1, used),
    pb = ports(b, d2, used)
  let best: Choice | null = null,
    cost = Infinity
  const region = occupied.filter((s) => s !== a && s !== b)
  const extraX = sx * 0.5,
    extraY = sy * 0.5
  function offer(A: number[], B: number[], knees: number[][]) {
    const z = [[A[0], A[1]], ...knees, [B[0], B[1]]]
    const first = z[1],
      last = z.at(-2)!
    if (
      (first[0] - A[0]) * A[2] + (first[1] - A[1]) * A[3] < 40 ||
      (last[0] - B[0]) * B[2] + (last[1] - B[1]) * B[3] < 40
    )
      return
    const seg: Box[] = []
    let v = knees.length * 22,
      span = 0
    for (let k = 1; k < z.length; k++) {
      const s = segment(z[k - 1], z[k])
      if (s.w * s.h || s.w + s.h < 22) return
      if ((k > 1 && near(s, a)) || (k < z.length - 1 && near(s, b))) return
      const inter = collision(s, region)
      if (inter < 0) return
      if (seg.some((t, i) => i < k - 2 && near(t, s))) return
      seg.push(s)
      span = Math.max(span, s.w + s.h)
      v += inter * 10000 + (s.w + s.h) * 0.35
      if (v >= cost) return
    }
    if (span < 106) return
    cost = v
    best = { points: z, segments: seg, score: v }
  }
  for (const A of pa)
    for (const B of pb) {
      const [x, y, h, v] = A,
        [u, w, k, l] = B
      if (h && k) {
        for (const X of [(x + u) / 2, center(a)[0] + h * extraX, center(b)[0] + k * extraX])
          offer(A, B, [
            [X, y],
            [X, w],
          ])
      } else if (v && l) {
        for (const Y of [(y + w) / 2, center(a)[1] + v * extraY, center(b)[1] + l * extraY])
          offer(A, B, [
            [x, Y],
            [u, Y],
          ])
      } else if (h && l) {
        offer(A, B, [[u, y]])
        const X = center(a)[0] + h * extraX,
          Y = center(b)[1] + l * extraY
        offer(A, B, [
          [X, y],
          [X, Y],
          [u, Y],
        ])
      } else {
        offer(A, B, [[x, w]])
        const Y = center(a)[1] + v * extraY,
          X = center(b)[0] + k * extraX
        offer(A, B, [
          [x, Y],
          [X, Y],
          [X, w],
        ])
      }
    }
  if ((!best || cost >= 10000) && level) {
    const [ax, ay] = center(a),
      [bx, by] = center(b)
    for (const A of pa)
      for (const B of pb) {
        const [x, y, h, v] = A,
          [u, w, k, l] = B
        if (h && k) {
          const x1 = ax + h * extraX,
            x2 = bx + k * extraX
          for (const Y of [ay - extraY, ay + extraY, by - extraY, by + extraY])
            offer(A, B, [
              [x1, y],
              [x1, Y],
              [x2, Y],
              [x2, w],
            ])
        } else if (v && l) {
          const y1 = ay + v * extraY,
            y2 = by + l * extraY
          for (const X of [ax - extraX, ax + extraX, bx - extraX, bx + extraX])
            offer(A, B, [
              [x, y1],
              [X, y1],
              [X, y2],
              [u, y2],
            ])
        }
      }
  }
  return best
}
function route(g: LayoutGraph, xy: number[][], mode = 0, spacing = 1) {
  const { edges, degree } = g
  const sx = g.sx * spacing,
    sy = g.sy * spacing
  const boxes = xy.map(([x, y], i) => rect(g, i, x * sx, y * sy))
  const occupied = boxes.slice(),
    used = new Set<string>(),
    lines = Array<number[][]>(g.m)
  const priority = edges.map(([a, b], k) => {
    const dx = Math.abs(xy[a][0] - xy[b][0]),
      dy = Math.abs(xy[a][1] - xy[b][1])
    const span = dx + dy
    return {
      k,
      rank:
        mode === 0
          ? (dx * dy > 0 ? 100 : 0) + span - 0.05 * (degree[a] + degree[b])
          : mode === 1
            ? span * 2 - degree[a] - degree[b]
            : -Math.max(degree[a], degree[b]) * 8 + span,
    }
  })
  priority.sort((a, b) => a.rank - b.rank)
  for (const { k } of priority) {
    const [a, b] = edges[k]
    const candidates = choices(boxes[a], boxes[b], degree[a] > 2, degree[b] > 2, occupied)
    let choice: Choice | null = null
    for (const c of candidates) {
      if (used.has(c.points[0].join()) || used.has(c.points.at(-1)!.join())) continue
      if (!choice || c.score < choice.score) choice = c
    }
    if (!choice || choice.score >= 10000) {
      const alt = detour(boxes[a], boxes[b], degree[a], degree[b], occupied, used, sx, sy, mode)
      if (alt && (!choice || alt.score < choice.score)) choice = alt
      if (!choice) return null
    }
    used.add(choice.points[0].join())
    used.add(choice.points.at(-1)!.join())
    occupied.push(...choice.segments)
    lines[k] = choice.points
  }
  return g.place(boxes, lines) ?? null
}
export function fixed(g: LayoutGraph, xy: number[][], deep = false) {
  if (new Set(xy.map((p) => p.join())).size !== g.n) return null
  const p = route(g, xy)
  if (p && !p.q.crossings) return p
  let best = p
  for (const mode of [1, 2]) {
    const r = route(g, xy, mode)
    if (r && (!best || r.q.cost < best.q.cost)) best = r
    if (best && !best.q.crossings) break
  }
  if (!best && deep) best = route(g, xy, 1, 1.5) || route(g, xy, 2, 1.5)
  return best
}
