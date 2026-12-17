import type { ERRoutedRelation } from './erRouting'

type Rect = { x: number; y: number; w: number; h: number }
type Spot = { x: number; y: number; rx: number }
type Segment = { horizontal: boolean; at: number; start: number; end: number }

function segments(points: number[][]) {
  return points.slice(1).map(([x, y], i): Segment => {
    const [sx, sy] = points[i]
    const horizontal = y === sy
    const [a, b] = horizontal ? [sx, x] : [sy, y]
    return { horizontal, at: horizontal ? y : x, start: Math.min(a, b), end: Math.max(a, b) }
  })
}

function hits(s: Segment, box: Rect) {
  const { x, y, w, h } = box
  return s.horizontal
    ? y - 1 < s.at && s.at < y + h + 1 && s.start < x + w + 1 && x - 1 < s.end
    : x - 1 < s.at && s.at < x + w + 1 && s.start < y + h + 1 && y - 1 < s.end
}

function conflict(a: Segment, b: Segment) {
  if (a.horizontal !== b.horizontal) {
    return a.start <= b.at && b.at <= a.end && b.start <= a.at && a.at <= b.end ? 2000 : 0
  }
  if (Math.min(a.end, b.end) <= Math.max(a.start, b.start)) return 0
  const gap = Math.abs(a.at - b.at)
  return gap < 1 ? 10000 : gap < 3 ? 2 : 0
}

/** Preserve the order of the ellipses along each side, including dense rings. */
function preferredPorts(owner: Rect, spots: Spot[]) {
  const x = owner.x + owner.w / 2, y = owner.y + owner.h / 2
  const sides: number[][] = [[], [], [], []]
  spots.forEach((s, i) => {
    // Ellipses are wider than they are tall. Approach them from the side
    // unless a direct horizontal connection is possible.
    const horizontal = Math.abs(s.y - y) < owner.h / 2 + 4
    sides[horizontal ? s.x < x ? 0 : 1 : s.y < y ? 2 : 3].push(i)
  })
  const ports: number[][] = []
  sides.forEach((ids, side) => {
    const axis = side < 2 ? 'y' : 'x'
    ids.sort((a, b) => spots[a][axis] - spots[b][axis])
    ids.forEach((id, rank) => {
      const fraction = (rank + 1) / (ids.length + 1)
      ports[id] = side < 2
        ? [owner.x + side * owner.w, owner.y + fraction * owner.h]
        : [owner.x + fraction * owner.w, owner.y + (side - 2) * owner.h]
    })
  })
  return ports
}

/**
 * Route from a rectangle border to an ellipse border. Try each axis in turn.
 * Straight connections take priority, then one bend, then an offset dogleg.
 */
function candidates(owner: Rect, field: Rect, ideal: number[]) {
  const routes: number[][][] = []
  for (const horizontal of [true, false]) {
    const point = (u: number, v: number) => horizontal ? [u, v] : [v, u]
    const project = ({ x, y, w, h }: Rect) => [
      ...point(x + w / 2, y + h / 2), ...point(w / 2, h / 2),
    ]
    const [u, v, ru, rv] = project(owner)
    const [x, y, rx, ry] = project(field)
    const dir = Math.sign(x - u), side = Math.sign(y - v)
    const first = u + dir * ru, last = x - dir * rx
    const gap = (last - first) * dir
    if (Math.abs(x - u) <= ru + 2) continue

    // The two projections overlap: one line can reach the ellipse at its true boundary.
    const aligned = Math.max(v - rv + 4, Math.min(y, v + rv - 4))
    const offset = (aligned - y) / ry
    if (gap > 0 && Math.abs(offset) < 0.8) {
      routes.push([point(first, aligned), point(x - dir * rx * Math.sqrt(1 - offset * offset), aligned)])
    }
    const clear = Math.max(0, Math.min(0.85, (Math.abs(y - v) - ry - 10) / rv))
    const slot = (ideal[horizontal ? 1 : 0] - v) / ((side || 1) * rv)
    for (const fraction of [slot, clear, 0, 0.12, 0.25, 0.4, 0.6, 0.75, 0.9, -0.45]) {
      if (Math.abs(fraction) >= 1) continue
      const port = v + (side || 1) * rv * fraction
      const offset = (port - y) / ry
      if (gap > 0 && Math.abs(offset) < 0.8) {
        routes.push([point(first, port), point(x - dir * rx * Math.sqrt(1 - offset * offset), port)])
      }
      if (Math.abs(y - port) > ry + 3) {
        routes.push([point(first, port), point(x, port), point(x, y - side * ry)])
      }
      if (gap < 14 || Math.abs(y - port) < 4) continue
      for (const t of [0.5, 0.25, 0.75]) {
        const lane = first + dir * gap * t
        routes.push([point(first, port), point(lane, port), point(lane, y), point(last, y)])
      }
    }
  }
  return routes
}

/** Route a field ring together so neighboring links can claim different ports. */
export function routeFieldLinks(owner: Rect, spots: Spot[], ry: number, relations: ERRoutedRelation[]) {
  const ports = preferredPorts(owner, spots)
  const fields = spots.map(s => ({ x: Math.round(s.x) - s.rx, y: Math.round(s.y) - ry, w: s.rx * 2, h: ry * 2 }))
  const occupied = relations.flatMap(r => segments(r.points))
  const obstacles = [...fields, ...relations.map(r => ({
    x: r.diamond.x - 28, y: r.diamond.y - 16, w: 56, h: 32,
  }))]
  const result: number[][][] = []
  const jobs = fields.map((field, index) => {
    const routes = candidates(owner, field, ports[index])
    return { field, index, routes, direct: routes.some(line => line.length === 2) }
  })
  jobs.sort((a, b) => Number(b.direct) - Number(a.direct))
  for (const { field, index, routes } of jobs) {
    let best: number[][] | undefined, bestCost = Infinity
    const port = ports[index]
    for (const route of routes) {
      const lines = segments(route)
      const offset = Math.hypot(route[0][0] - port[0], route[0][1] - port[1])
      let cost = (lines.length - 1) * 60 + offset * 0.7
      for (const s of lines) {
        cost += (s.end - s.start) * 0.1
        if (obstacles.some(box => box !== field && hits(s, box))) cost += 1_000_000
        for (const used of occupied) cost += conflict(s, used)
      }
      if (cost < bestCost) {
        best = route
        bestCost = cost
      }
    }
    if (!best) {
      const x = owner.x + owner.w / 2, y = owner.y + owner.h / 2
      const fx = field.x + field.w / 2, fy = field.y + field.h / 2
      best = [[x, y], [x, fy], [fx, fy]]
    }
    occupied.push(...segments(best))
    result[index] = best
  }
  return result
}
