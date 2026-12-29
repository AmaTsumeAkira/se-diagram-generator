import type { DiagramConfig } from '../../types/diagram'
import { beatsBaseline } from '../erGridRank'
import { measureErLayout } from '../erLayoutQuality'
import { assignSites } from './assignment'
import { beam } from './beam'
import { buildGraph, type LayoutGraph, type LayoutResult } from './graph'
import { rootOrder } from './order'
import { adjacentMoves, compactRoutes, exploreSites } from './optimize'
import { predictCenters } from './predict'
import { fixed } from './router'

const key = (x: number, y: number) => x * 2048 + y
const dirs = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

// Short coordinate descent from the assignment. Trial moves use only grid
// occupancy and distances. Final layouts must pass the actual ER renderer.
function polish(g: LayoutGraph, coords: number[][], hint: number[][]) {
  const { n, adj, edges, sx, sy, degree } = g
  const pos = coords.map((a) => a.slice())
  const occupied = new Map(pos.map(([x, y], i) => [key(x, y), i]))
  const cost = () => {
    let loss = 0,
      x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity
    for (let i = 0; i < n; i++) {
      const x = pos[i][0],
        y = pos[i][1]
      x0 = Math.min(x, x0)
      x1 = Math.max(x, x1)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
      loss += 0.14 * ((x - hint[i][0]) ** 2 + (y - hint[i][1]) ** 2)
    }
    for (let k = 0; k < edges.length; k++) {
      const [i, j] = edges[k],
        u = pos[i][0],
        v = pos[i][1],
        dx = pos[j][0] - u,
        dy = pos[j][1] - v
      loss += (Math.abs(dx) * sx + Math.abs(dy) * sy) * 0.003
      if (dx && dy) {
        loss += 3.9
        if (occupied.has(key(u + dx, v)) && occupied.has(key(u, v + dy))) loss += 1.8
      } else {
        for (let a = 1; a < Math.abs(dx + dy); a++) {
          if (occupied.has(key(u + a * Math.sign(dx), v + a * Math.sign(dy)))) {
            loss += 6
            break
          }
        }
      }
    }
    return loss + 0.05 * (x1 - x0 + 1) * (y1 - y0 + 1) + 0.09 * Math.abs(x1 - x0 - 0.85 * (y1 - y0))
  }
  let last = cost()
  for (let round = 0; round < 3; round++) {
    let changes = 0
    const visit = g.order.slice().sort((a, b) => (round === 1 ? degree[b] - degree[a] : degree[a] - degree[b]))
    for (const i of visit) {
      const [x, y] = pos[i]
      const seen = new Set<number>()
      let best = last,
        candidate: [number, number, number | undefined] | null = null
      for (const j of adj[i]) {
        const [u, v] = pos[j]
        for (const [dx, dy] of dirs) {
          const a = u + dx,
            b = v + dy,
            t = key(a, b),
            k = occupied.get(t)
          if (k === i || seen.has(t)) continue
          seen.add(t)
          pos[i] = [a, b]
          occupied.set(t, i)
          if (k !== undefined) {
            pos[k] = [x, y]
            occupied.set(key(x, y), k)
          } else occupied.delete(key(x, y))
          const trial = cost()
          if (trial < best - 1e-5) {
            candidate = [a, b, k]
            best = trial
          }
          if (k !== undefined) {
            pos[k] = [a, b]
            occupied.set(t, k)
          } else occupied.delete(t)
          pos[i] = [x, y]
          occupied.set(key(x, y), i)
        }
      }
      if (candidate) {
        const [a, b, k] = candidate
        pos[i] = [a, b]
        occupied.set(key(a, b), i)
        if (k !== undefined) {
          pos[k] = [x, y]
          occupied.set(key(x, y), k)
        } else occupied.delete(key(x, y))
        changes++
        last = best
      }
    }
    if (!changes) break
  }
  return pos
}

// Score every candidate against the original grid, never just against the
// last improvement. That keeps the area and routing limits from drifting.
export async function refineHybrid(
  input: DiagramConfig,
  base: DiagramConfig | undefined,
  load: () => Promise<Float32Array>,
) {
  const g = buildGraph(input)
  if (!g) return base
  const weights = await load()
  const xy = predictCenters(g, weights)
  const quality = base ? measureErLayout(base) : undefined
  let best = base,
    cost = quality?.cost ?? Infinity
  function consider(p: LayoutResult | null) {
    if (p && p.q.cost < cost && (!quality || beatsBaseline(p.q, quality))) {
      best = p.result
      cost = p.q.cost
      return true
    }
    return false
  }

  const roots = rootOrder(g)
  for (const k of [0, 1]) consider(beam(g, roots[k], k, 10, null))

  const snapped = assignSites(xy)
  consider(fixed(g, snapped))
  const refined = polish(g, snapped, xy)
  if (refined.some(([x, y], i) => x !== snapped[i][0] || y !== snapped[i][1])) consider(fixed(g, refined, true))

  const near = g.order.slice().sort((a, b) => Math.hypot(...xy[a]) - Math.hypot(...xy[b]))
  consider(beam(g, near[0], 2, 10, xy))
  consider(
    beam(
      g,
      near.at(-1)!,
      3,
      10,
      xy.map(([x, y]) => [y, x]),
    ),
  )
  // An easy drawing needs no additional search. When edges still cross,
  // allow local swaps to escape greedy placements of shared neighbors.
  if (!best || measureErLayout(best).crossings) {
    const search = g.projected ? g : buildGraph(input, true)!
    const initial = g.projected ? snapped : assignSites(predictCenters(search, weights))
    let winner: number[][] | undefined
    for (const sites of exploreSites(search, initial)) {
      const trial = fixed(search, sites, true)
      if (trial && consider(trial)) {
        if (!trial.q.crossings) return compactRoutes(trial.result)
        winner = sites
      }
    }
    if (winner) {
      for (const sites of adjacentMoves(winner)) {
        const trial = fixed(search, sites, true)
        if (trial && consider(trial) && !trial.q.crossings) break
      }
    }
    if (best && best !== base) return compactRoutes(best)
  }
  return best
}
