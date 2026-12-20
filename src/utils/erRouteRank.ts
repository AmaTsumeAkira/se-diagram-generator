import type { ERBoxInput, ERRoutedRelation } from './erRouting'
export type RouteRanker = (candidates: ERRoutedRelation[][], baseline: number, boxes: ERBoxInput[]) => number

interface Segment {
  horizontal: boolean
  axis: number
  lo: number
  hi: number
  route: number
}
export function routeFeatures(routes: ERRoutedRelation[], boxes: ERBoxInput[]) {
  let turns = 0,
    length = 0,
    longest = 0,
    detour = 0,
    crossings = 0,
    shared = 0,
    near = 0,
    short = 0,
    blocked = 0
  const segments: Segment[] = []
  for (const [route, r] of routes.entries()) {
    const pts = r.points
    if (pts.length < 2) return
    const [x, y] = pts[0],
      [u, v] = pts.at(-1)!
    let travel = 0
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = pts[i - 1],
        [c, d] = pts[i]
      if ((a !== c && b !== d) || ![a, b, c, d].every(Number.isFinite)) return
      if (a === c && b === d) continue
      const horizontal = b === d
      const [start, end] = horizontal ? [a, c] : [b, d]
      const segment = {
        route,
        horizontal,
        axis: horizontal ? b : a,
        lo: Math.min(start, end),
        hi: Math.max(start, end),
      }
      const span = segment.hi - segment.lo
      if (span < 18) short++
      travel += span
      const prev = segments.at(-1)
      if (prev?.route === route && prev.horizontal !== horizontal) turns++
      for (const other of segments) {
        if (other.route === route) continue
        if (other.horizontal !== horizontal) {
          if (
            segment.axis > other.lo &&
            segment.axis < other.hi &&
            other.axis > segment.lo &&
            other.axis < segment.hi
          )
            crossings++
        } else {
          const overlap = Math.max(0, Math.min(segment.hi, other.hi) - Math.max(segment.lo, other.lo))
          const apart = Math.abs(segment.axis - other.axis)
          if (apart < 0.5) shared += overlap
          else if (apart < 10) near += overlap
        }
      }
      for (const box of boxes) {
        const axis = horizontal ? box.y : box.x,
          lo = horizontal ? box.x : box.y
        if (
          segment.axis > axis + 0.1 &&
          segment.axis < axis + (horizontal ? box.h : box.w) - 0.1 &&
          segment.hi > lo + 0.1 &&
          segment.lo < lo + (horizontal ? box.w : box.h) - 0.1
        )
          blocked++
      }
      segments.push(segment)
    }
    length += travel
    longest = Math.max(longest, travel)
    detour += travel - Math.abs(x - u) - Math.abs(y - v)
  }
  return [blocked, crossings, turns, shared / 100, near / 100, short, length / 100, detour / 100, longest / 100]
}

// Each of the first six costs must not increase. Route geometry and semantic
// identities are never predicted. We only choose among complete alternatives.
export function safeRoute(next: number[], base: number[]) {
  return (
    next[0] === 0 &&
    next.slice(0, 6).every((value, i) => value <= base[i]) &&
    next[6] <= base[6] + 0.001 &&
    next[7] <= base[7] + 0.001 &&
    next[8] <= base[8] * 1.05 + 0.001
  )
}
export function routeRanker(weights: unknown): RouteRanker | undefined {
  if (
    !Array.isArray(weights) ||
    weights.length !== 9 ||
    !Array.from(weights).every(n => Number.isFinite(n) && n >= 0 && n < 1000) ||
    !weights.some(n => n > 0)
  )
    return
  const cost = (xs: number[]) => xs.reduce((s, v, i) => s + v * weights[i], 0)
  return (candidates, baseline, boxes) => {
    const original = candidates[baseline]
    if (!original?.length) return baseline
    const base = routeFeatures(original, boxes)
    if (!base) return baseline
    let best = baseline,
      least = cost(base)
    const ids = new Set(original.map(r => r.id))
    if (ids.size !== original.length) return baseline
    for (const [i, routes] of candidates.entries()) {
      if (
        i === baseline ||
        routes.length !== ids.size ||
        new Set(routes.map(r => r.id)).size !== ids.size ||
        !routes.every(r => ids.has(r.id))
      )
        continue
      const xs = routeFeatures(routes, boxes)
      if (!xs || !safeRoute(xs, base)) continue
      const prediction = cost(xs)
      if (Number.isFinite(prediction) && prediction < least - 1e-6) {
        best = i
        least = prediction
      }
    }
    return best
  }
}
