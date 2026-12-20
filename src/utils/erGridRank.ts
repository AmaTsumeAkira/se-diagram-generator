import type { GridChoice } from './erGridLayout'
import type { GridRefiner } from './erCompactLayout'
import { measureErLayout, type ErLayoutQuality } from './erLayoutQuality'

/** Cheap features before placing diamonds, cardinalities and testing collisions. */
export function gridFeatures({ boxes, lines, crossings }: GridChoice): number[] {
  let turns = 0, indirect = 0, length = 0, longest = 0
  for (const line of lines.values()) {
    turns += line.length - 2
    if (line.length > 2) indirect++
    let span = 0
    for (let i = 1; i < line.length; i++) {
      const [x, y] = line[i], [u, v] = line[i - 1]
      const gap = Math.abs(x - u) + Math.abs(y - v)
      span += gap
    }
    length += span
    longest = Math.max(longest, span)
  }
  const nodes = [...boxes.values()]
  const width = Math.max(...nodes.map(b => b.x + b.w)) - Math.min(...nodes.map(b => b.x))
  const height = Math.max(...nodes.map(b => b.y + b.h)) - Math.min(...nodes.map(b => b.y))
  return [crossings, indirect, turns, length / 100, longest / 100, Math.sqrt(width * height) / 100, Math.max(width,1.35*height) / 100]
}

/** Model predictions only buy a few extra placement attempts. Geometry has the final say. */
export function beatsBaseline(next: ErLayoutQuality, base: ErLayoutQuality) {
  return !next.violations && next.cost < base.cost - 1 &&
    next.crossings <= base.crossings && next.bends <= base.bends &&
    next.indirectRelations <= base.indirectRelations && next.sharedLength <= base.sharedLength &&
    next.crowdedLength <= base.crowdedLength && next.portCongestion <= base.portCongestion &&
    next.shortSegments <= base.shortSegments && next.area <= base.area * 1.15
}

export function gridRanker(weights: number[]): GridRefiner {
  return (baseline, first, remaining, place) => {
    if (!Array.isArray(weights) || ![6,7].includes(weights.length) || !Array.from(weights).every(Number.isFinite)) return
    const base = measureErLayout(baseline)
    if (base.violations) return
    // A straight drawing can still span too many cells. Let it try one shorter
    // arrangement without spending the full search budget on an easy case.
    const budget = base.bends || base.crossings ? 4 : 1
    const predict = (xs: number[]) => xs.reduce((s, x, i) => s + (weights[i] ?? 0) * x, 0)
    const threshold = predict(gridFeatures(first))
    if (!Number.isFinite(threshold)) return
    const ranked = []
    const seen = new Set<string>()
    for (const choice of remaining) {
      const features = gridFeatures(choice)
      // Apply the cheap geometry checks before filling the shortlist. Otherwise
      // a high-scoring but unusable candidate can displace a feasible one.
      const [crossings, indirect, turns, , , extent] = features
      if (crossings > base.crossings || indirect > base.indirectRelations || turns > base.bends ||
        (extent * 100) ** 2 > base.area * 1.15) continue
      const score = predict(features)
      if (!Number.isFinite(score) || score >= threshold) continue
      const key = features.join()
      if (seen.has(key)) continue
      seen.add(key)
      ranked.push({ choice, score })
    }
    let best = baseline, quality = base
    for (const { choice } of ranked.sort((a, b) => a.score - b.score).slice(0, budget)) {
      const candidate = place(choice)
      if (!candidate) continue
      const next = measureErLayout(candidate)
      if (beatsBaseline(next, base) && next.cost < quality.cost) {
        best = candidate
        quality = next
      }
    }
    return best
  }
}
