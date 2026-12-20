import { routeRelations, type ERBoxInput, type ERRelationInput } from '../../src/utils/erRouting.ts'
import { routeFeatures, type RouteRanker } from '../../src/utils/erRouteRank.ts'

// Hold out entire graph families and a different spacing regime. No sample,
// name or diagram from a visitor or a regression fixture is read here.
export const trainFamilies = ['branch', 'mesh', 'cycle', 'hub'] as const
export const heldFamilies = ['ladder', 'wheel'] as const
type Family = (typeof trainFamilies)[number] | (typeof heldFamilies)[number]

export function routeSample(family: Family, seed: number, rank?: RouteRanker) {
  let state = seed
  const random = (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * max)
  }
  const stress = family === 'ladder' || family === 'wheel'
  const n = stress ? 6 + random(3) * 2 : 4 + random(6)
  const cols = Math.ceil(Math.sqrt(n))
  const cells = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[cells[i], cells[j]] = [cells[j], cells[i]]
  }
  const boxes: ERBoxInput[] = cells.map((cell, i) => {
    const w = 82 + random(6) * 12,
      h = 32 + random(3) * 10
    return {
      id: String(i),
      x: (cell % cols) * (stress ? 205 : 248) - w / 2 + (random(3) === 0 ? random(24) : 0),
      y: Math.floor(cell / cols) * (stress ? 217 : 169) - h / 2 + (random(3) === 0 ? random(25) : 0),
      w,
      h,
    }
  })
  const links: ERRelationInput[] = []
  function link(a: number, b: number) {
    if (a === b || links.some(r => r.id === [a, b].sort().join('-'))) return
    links.push({
      id: [a, b].sort().join('-'),
      srcId: String(a),
      tgtId: String(b),
      label: 'R',
      srcCard: '1',
      tgtCard: 'N',
    })
  }
  for (let i = 1; i < n; i++) {
    if (family === 'ladder') {
      if (i % 2) link(i - 1, i)
      if (i >= 2) link(i - 2, i)
    } else if (family === 'wheel') {
      link(0, i)
      link(i, i === n - 1 ? 1 : i + 1)
    } else link(family === 'hub' ? 0 : family === 'cycle' ? i - 1 : random(i), i)
  }
  if (family === 'mesh') for (let j = 0; j < Math.ceil(n / 2); j++) link(random(n), random(n))
  if (family === 'cycle') link(0, n - 1)
  let baseline = 0,
    selected = 0
  let choices: number[][] = []
  routeRelations(boxes, links, {
    spreadAnchors: true,
    separateOverlaps: true,
    avoidDiamonds: true,
    skipCards: true,
    rankRoutes: (all, first, bounds) => {
      baseline = first
      selected = rank?.(all, first, bounds) ?? first
      choices = all.map(routes => (routes.length === links.length ? (routeFeatures(routes, bounds) ?? []) : []))
      return selected
    },
  })
  return { choices, baseline, selected }
}

// Synthetic preferences: errors dominate line aesthetics. Use a nonlinear
// penalty for crowding and excessive detours, scored after full routing.
export function routeCost(x: number[]) {
  const [blocks, cross, bends, shared, near, short, length, extra, longest] = x
  return (
    blocks * 1e6 +
    cross * 260 +
    bends * 18 +
    shared * 210 +
    near * 38 +
    short * 11 +
    length * 15 +
    4 * extra ** 1.15 +
    longest * 3 +
    Math.sqrt(near * shared) * 12
  )
}
