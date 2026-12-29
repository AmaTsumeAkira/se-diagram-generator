import type { DiagramConfig } from '../../types/diagram'
import { textWidth } from '../diagramGeometry'
import { diamondHalfWidth } from '../erCompactLayout'
import { beatsBaseline } from '../erGridRank'
import { chenEntityWidth, ER_ENT_H } from '../erLayout'
import { measureErLayout } from '../erLayoutQuality'
import type { LayoutGraph } from './graph'

const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
]

// The straight-segment proxy cannot see a bend hidden by a diamond.
// Finish with neighboring moves scored by the real router.
export function* adjacentMoves(pos: number[][]) {
  for (const [i, [x, y]] of pos.entries()) {
    for (const [dx, dy] of directions) {
      const j = pos.findIndex(([u, v]) => u === x + dx && v === y + dy)
      if (j >= 0 && j < i) continue
      const next = pos.slice()
      next[i] = [x + dx, y + dy]
      if (j >= 0) next[j] = pos[i]
      yield next
    }
  }
}
const turn = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

// Cheap proxy for a proposed move. Penalize blocked sight lines and crossings
// between nonincident edges. Actual orthogonal routes determine acceptance.
function energy({ edges }: LayoutGraph, pos: number[][]) {
  let loss = 0,
    left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const [x, y] of pos) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  loss += 0.2 * (right - left + 1) * (bottom - top + 1) + 0.5 * Math.abs(right - left - (bottom - top))
  for (let i = 0; i < edges.length; i++) {
    const a = pos[edges[i][0]],
      b = pos[edges[i][1]]
    const x = Math.abs(a[0] - b[0]),
      y = Math.abs(a[1] - b[1])
    loss += x * 1.2 + y + 0.12 * (x + y) ** 2 + (x && y ? 3.5 : 0)
    for (const c of pos) {
      if (c === a || c === b || turn(a, b, c)) continue
      if (
        Math.abs(c[0] - a[0]) <= x &&
        Math.abs(c[1] - a[1]) <= y &&
        Math.abs(c[0] - b[0]) <= x &&
        Math.abs(c[1] - b[1]) <= y
      )
        loss += x && y ? 3 : 8
    }
    for (let j = 0; j < i; j++) {
      const c = pos[edges[j][0]],
        d = pos[edges[j][1]]
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) loss += 7
    }
  }
  return loss
}

/** Deterministic simulated annealing, initialized from the model prediction.
 * A move onto an occupied site exchanges two entities. The work per move is
 * quadratic in the edge count, so dense graphs get fewer restarts. */
export function* exploreSites(g: LayoutGraph, initial: number[][]) {
  const steps = 70 * g.n
  const runs = Math.max(2, Math.min(64, Math.floor(480000 / (g.n * g.m * g.m))))
  const cooling = 0.02 ** (1 / steps)
  for (let run = 1; run <= runs; run++) {
    let seed = Math.imul(run, 0x9e3779b9)
    const random = () => {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      return (seed >>> 0) / 4294967296
    }
    const pick = (n: number) => Math.floor(n * random())
    const pos = initial.slice()
    let best = initial,
      score = energy(g, pos),
      minimum = score,
      temperature = 7
    for (let step = 0; step < steps; step++) {
      temperature *= cooling
      const i = pick(g.n),
        old = pos[i]
      const anchor = random() < 0.75 ? pos[g.adj[i][pick(g.degree[i])]] : old
      const [dx, dy] = directions[pick(random() < 0.7 ? 4 : 8)]
      const x = anchor[0] + dx,
        y = anchor[1] + dy
      const j = pos.findIndex((p) => p[0] === x && p[1] === y)
      if (j === i) continue
      const previous = pos[j]
      pos[i] = [x, y]
      if (j >= 0) pos[j] = old
      const next = energy(g, pos)
      if (next < score || random() < Math.exp((score - next) / temperature)) {
        score = next
        if (score < minimum) {
          minimum = score
          best = pos.slice()
        }
      } else {
        pos[i] = old
        if (j >= 0) pos[j] = previous
      }
    }
    yield best
    yield best.map(([x, y]) => [y, x])
  }
}

// Delete empty strips, moving every coordinate on either side together.
// Reserve the full extent of each box and role label, plus space for bends.
export function compactRoutes(layout: DiagramConfig) {
  const result = structuredClone(layout)
  for (const axis of ['x', 'y'] as const) {
    const vertical = axis === 'y',
      key = vertical ? 1 : 0
    const bands: number[][] = []
    const reserve = (x: number, radius: number) => bands.push([x - radius, x + radius])
    for (const { data, type } of result.nodes) {
      if (type === 'erDiamond') reserve(data[axis]!, vertical ? 16 : diamondHalfWidth(data.label))
      else {
        const half = (vertical ? ER_ENT_H : chenEntityWidth(data)) / 2
        reserve(data[axis]! + half, half)
      }
    }
    for (const { data } of result.edges) {
      for (const end of ['source', 'target']) {
        const at = data![end + 'CardAt'] as { x: number; y: number }
        const label = [data![end + 'Card'], data![end + 'Role']].filter(Boolean).join(' ')
        reserve(at[axis], vertical ? 10 : textWidth(label, 14) / 2 + 2)
      }
      for (const pt of data!.line as number[][]) reserve(pt[key], 6)
    }
    bands.sort((a, b) => a[0] - b[0])
    let right = bands[0][1],
      shift = 0
    const offsets: number[][] = []
    for (const [lo, hi] of bands) {
      const gap = vertical ? 14 : 18
      if (lo > right + gap) {
        shift += lo - right - gap
        offsets.push([lo, shift])
      }
      right = Math.max(right, hi)
    }
    const move = (x: number) => x - (offsets.findLast(([lo]) => lo <= x)?.[1] ?? 0)
    for (const { data } of result.nodes) data[axis] = move(data[axis]!)
    for (const { data } of result.edges) {
      for (const at of [data!.sourceCardAt, data!.targetCardAt] as { x: number; y: number }[]) at[axis] = move(at[axis])
      for (const pt of data!.line as number[][]) pt[key] = move(pt[key])
    }
  }
  return beatsBaseline(measureErLayout(result), measureErLayout(layout)) ? result : layout
}
