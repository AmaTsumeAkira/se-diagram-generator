import { choices, near, type Box } from '../erGridLayout'
import { rect, type LayoutGraph, type LayoutResult } from './graph'
import { orderPlan, type Step } from './order'

type Bounds = { l: number; r: number; t: number; b: number; cost: number; prior: number; rank: number }
type State = Bounds & { boxes: Box[]; lines: number[][][]; occ: Box[] }
type Child = Bounds & { state: State; box: Box; occupied: Box[]; drawn: [number, number[][]][] }

const ring: number[][][] = []
for (let k = 1; k <= 3; k++) {
  const cells = []
  for (let dx = -k; dx <= k; dx++)
    for (let dy = -k; dy <= k; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === k) cells.push([dx, dy])
  cells.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]))
  ring.push(cells)
}
const point = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2]
const initial = (g: LayoutGraph, i: number): State => {
  const b = rect(g, i, 0, 0),
    boxes = Array<Box>(g.n),
    lines = Array<number[][]>(g.m)
  boxes[i] = b
  return { boxes, lines, occ: [b], cost: 0, prior: 0, l: 0, r: 0, t: 0, b: 0, rank: 0 }
}
function expand(
  g: LayoutGraph,
  states: State[],
  step: Step,
  root: number,
  hint: number[][] | null,
  style: number,
  extended: boolean,
  width: number,
): State[] {
  const { i, links, future } = step,
    { sx, sy, degree, edges } = g
  const cx = hint ? hint[i][0] - hint[root][0] : 0,
    cy = hint ? hint[i][1] - hint[root][1] : 0
  const out: Child[] = []
  const hard = links.length > 1
  let worst = Infinity
  for (const state of states) {
    const anchor = state.boxes[links[0][1]]
    const [ax, ay] = point(anchor)
    const sc = out.length
    // Widen individual congested neighbourhoods first. A stagnating beam
    // reopens the archived frontier and is then allowed to use the outer ring.
    for (let rad = 0; rad < (extended ? 3 : 2); rad++) {
      if (rad === 1 && !extended && !hard && out.length > sc + 1 && degree[links[0][1]] <= 4) break
      if (rad === 2 && out.length > sc) break
      for (const [dx, dy] of ring[rad]) {
        const x = ax + dx * sx,
          y = ay + dy * sy
        if (!hint && ((x < 0 && state.l === state.r) || (y < 0 && state.t === state.b))) continue
        const box = rect(g, i, x, y)
        let hit = false
        for (const a of state.occ)
          if (near(box, a)) {
            hit = true
            break
          }
        if (hit) continue
        let cost = state.cost
        const drawn: Child['drawn'] = [],
          occupied = state.occ.slice()
        occupied.push(box)
        let reserve = 0
        for (const [k, j] of links) {
          const other = state.boxes[j],
            forward = edges[k][0] === i
          const [u, v] = edges[k]
          const options = choices(forward ? box : other, forward ? other : box, degree[u] > 2, degree[v] > 2, occupied)
          if (!options.length) {
            hit = true
            break
          }
          const best = options.reduce((a, b) => (a.score <= b.score ? a : b))
          const bends = best.points.length - 2
          let length = 0
          for (const seg of best.segments) length += seg.w + seg.h
          cost +=
            Math.floor(best.score / 10000) * 10000 +
            length * 0.35 +
            bends * 20 +
            (bends ? (style === 1 ? 450 : 1650) : 0)
          if (cost > worst) {
            hit = true
            break
          }
          occupied.push(...best.segments)
          drawn.push([k, best.points])
          if (hint) {
            const [ox, oy] = point(other)
            reserve +=
              95 *
              Math.min(
                5,
                Math.hypot((x - ox) / sx - (hint[i][0] - hint[j][0]), (y - oy) / sy - (hint[i][1] - hint[j][1])),
              )
          }
        }
        if (hit) continue
        const l = Math.min(state.l, x),
          r = Math.max(state.r, x),
          t = Math.min(state.t, y),
          b = Math.max(state.b, y)
        const spanX = r - l + Math.max(...g.w),
          spanY = b - t + g.h
        // Prefer room for the next branch, without relaxing any contact checks.
        if (future >= 2) {
          let spaces = 4
          for (const q of state.boxes)
            if (q) {
              const ax = Math.abs(x - q.x - q.w / 2),
                ay = Math.abs(y - q.y - q.h / 2)
              if ((ax === sx && ay === 0) || (ay === sy && ax === 0)) spaces--
            }
          reserve += Math.max(0, Math.min(future, 4) - spaces) * 245
        }
        const err = hint ? Math.min(6, Math.hypot(x / sx - cx, y / sy - cy)) : 0
        const prior = state.prior + reserve + err * (style === 2 ? 235 : 105)
        const size = Math.sqrt(spanX * spanY)
        const rank = cost + prior + 0.11 * size + 0.14 * Math.max(0, spanX - 1.42 * size, 1.35 * spanY - 1.42 * size)
        if (rank > worst) continue
        out.push({ state, box, occupied, drawn, cost, rank, prior, l, r, t, b })
      }
      if (out.length > width * 5) {
        out.sort((a, b) => a.rank - b.rank)
        out.length = width * 3
        worst = out.at(-1)!.rank
      }
    }
  }
  out.sort((a, b) => a.rank - b.rank)
  // Preserve part of the beam for geometrically different prefixes.
  const keep: Child[] = [],
    other: Child[] = []
  const per = new Map<State, number>()
  for (const child of out) {
    const q = per.get(child.state) || 0
    if (q < Math.max(2, Math.ceil(width / 4))) keep.push(child)
    else other.push(child)
    per.set(child.state, q + 1)
  }
  const selected = keep.slice(0, width)
  if (selected.length < width) selected.push(...other.slice(0, width - selected.length))
  const active = new Set(selected)
  for (const row of out) if (!active.has(row) && selected.length < width * 2) selected.push(row)
  return selected.map(({ state, box, occupied, drawn, ...rest }) => {
    const boxes = state.boxes.slice(),
      lines = state.lines.slice()
    boxes[i] = box
    for (const [k, points] of drawn) lines[k] = points
    return { ...rest, boxes, lines, occ: occupied }
  })
}
export function beam(g: LayoutGraph, root: number, style: number, width: number, hint: number[][] | null) {
  const order = orderPlan(g, root, style, hint)
  const stack: State[][] = [],
    arch: State[][] = []
  let retries = 0,
    depth = 1,
    extended = 0
  stack[0] = [initial(g, root)]
  while (depth < g.n) {
    let next = expand(g, stack[depth - 1], order[depth], root, hint, style, extended > 0, width)
    if (!next.length && !extended) {
      next = expand(g, stack[depth - 1], order[depth], root, hint, style, true, width)
    }
    if (!next.length) {
      let at = depth - 1
      while (at > 0 && !arch[at]?.length) at--
      if (!at || retries >= 2) break
      retries++
      stack[at] = arch[at]
      arch[at] = []
      depth = at + 1
      extended = 2
      continue
    }
    stack[depth] = next.slice(0, width)
    arch[depth] = next.slice(width)
    extended = Math.max(0, extended - 1)
    depth++
  }
  let best: LayoutResult | null = null
  if (depth === g.n) {
    for (const s of stack[depth - 1].sort((a, b) => a.cost - b.cost)) {
      const p = g.place(s.boxes, s.lines)
      if (p && (!best || best.q.cost > p.q.cost)) best = p
    }
  }
  return best
}
