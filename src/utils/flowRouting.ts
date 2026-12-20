import { flowSides, type FlowPoint, type FlowSide } from './flowShapes'
import type { FlowBox as Shape } from './flowSvg'
import type { CanvasBox } from './canvasGeometry'
import type { DiagramConfig } from '../types/diagram'
type FlowBox = Pick<Shape,'x'|'y'|'w'|'h'|'cx'|'cy'> & { symbol?: Shape['symbol']; node: { id: string } }

const vectors: Record<FlowSide, FlowPoint> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }

export function portPoint(box: FlowBox, side: FlowSide, distance = 0): FlowPoint {
  const [dx, dy] = vectors[side]
  const halfW = box.w * (box.symbol === 'inputOutput' ? .43 : .5)
  const halfH = box.h * (box.symbol === 'document' && side === 'bottom' ? .36 : .5)
  return [box.cx + (halfW + distance) * dx, box.cy + (halfH + distance) * dy]
}

export function closestPort(box: FlowBox, point: FlowPoint) {
  let closest: FlowSide = 'top', distance = Infinity
  for (const side of flowSides) {
    const [x, y] = portPoint(box, side)
    const d = Math.hypot(x - point[0], y - point[1])
    if (d < distance) { closest = side; distance = d }
  }
  return closest
}

function simplify(points: FlowPoint[]) {
  const out: FlowPoint[] = []
  for (const p of points) {
    const a = out.at(-2), b = out.at(-1)
    if (b && b[0] === p[0] && b[1] === p[1]) continue
    if (a && b && (a[0] === b[0] && b[0] === p[0] || a[1] === b[1] && b[1] === p[1])) {
      if ((b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]) < 0) return
      out.pop()
    }
    out.push(p)
  }
  return out
}

function intersects(a: FlowPoint, b: FlowPoint, box: FlowBox) {
  return Math.min(a[0], b[0]) < box.x + box.w + 3 && Math.max(a[0], b[0]) > box.x - 3 &&
    Math.min(a[1], b[1]) < box.y + box.h + 3 && Math.max(a[1], b[1]) > box.y - 3
}

/** Orthogonal paths for freely positioned shapes. Explicitly chosen ports stay
 * glued to their shape. Automatic ports are ranked by bends, length and clearance. */
export function routeFlow(boxes: FlowBox[], source: FlowBox, target: FlowBox,
  used: Set<string>, start?: FlowSide, end?: FlowSide): FlowPoint[] {
  let best: FlowPoint[] = [], score = Infinity
  const attempts: { a: FlowPoint; b: FlowPoint; p: FlowPoint; q: FlowPoint; penalty: number }[] = []
  const consider = (points: FlowPoint[], penalty: number) => {
    const line = simplify(points)
    if (!line || line.length < 2) return
    let value = penalty + (line.length - 2) * 24
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i]
      value += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
    }
    if (value >= score) return
    for (let i = 1; i < line.length; i++) {
      for (const box of boxes) {
        if (i === 1 && box === source || i === line.length - 1 && box === target) continue
        if (intersects(line[i - 1], line[i], box)) value += 100000
        if (value >= score) return
      }
    }
    best = line
    score = value
  }
  for (const from of start ? [start] : flowSides) for (const to of end ? [end] : flowSides) {
    if (source === target && from === to) continue
    const a = portPoint(source, from), b = portPoint(target, to)
    const gap = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))
    const stub = source === target ? 26 : Math.min(14, Math.max(1, gap / 3))
    const p = portPoint(source, from, stub), q = portPoint(target, to, stub)
    const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2
    const penalty = (used.has(source.node.id + ':' + from) ? 60 : 0) + (used.has(target.node.id + ':' + to) ? 55 : 0)
    consider([a, p, [p[0], q[1]], q, b], penalty)
    consider([a, p, [q[0], p[1]], q, b], penalty)
    consider([a, p, [mx, p[1]], [mx, q[1]], q, b], penalty)
    consider([a, p, [p[0], my], [q[0], my], q, b], penalty)
    attempts.push({ a, b, p, q, penalty })
  }
  if (score >= 100000) {
    // Find a clear lane around the interfering shapes, including U-turns.
    const left = Math.min(...boxes.map(b => b.x)) - 20, right = Math.max(...boxes.map(b => b.x + b.w)) + 20
    const top = Math.min(...boxes.map(b => b.y)) - 20, bottom = Math.max(...boxes.map(b => b.y + b.h)) + 20
    for (const { a, b, p, q, penalty } of attempts) {
      for (const x of [source.x - 20, source.x + source.w + 20, target.x - 20, target.x + target.w + 20, left, right])
        consider([a, p, [x, p[1]], [x, q[1]], q, b], penalty)
      for (const y of [source.y - 20, source.y + source.h + 20, target.y - 20, target.y + target.h + 20, top, bottom])
        consider([a, p, [p[0], y], [q[0], y], q, b], penalty)
    }
  }
  if (!best.length) {
    const a = portPoint(source, start ?? 'right'), b = portPoint(target, end ?? 'top')
    best = [a, [b[0], a[1]], b]
  }
  used.add(source.node.id + ':' + closestPort(source, best[0]))
  used.add(target.node.id + ':' + closestPort(target, best.at(-1)!))
  return best
}

export function orthogonalLinks(boxes: CanvasBox[], edges: DiagramConfig['edges']) {
  const shapes = boxes.map(b => ({ ...b, node: { id: b.id }, cx: b.x + b.w / 2, cy: b.y + b.h / 2 }))
  const byId = new Map(shapes.map(s => [s.id, s]))
  const used = new Set<string>()
  return new Map(edges.flatMap(edge => {
    const a = byId.get(edge.source), b = byId.get(edge.target)
    if (!a || !b) return []
    const points = routeFlow(shapes, a, b, used)
    const [x, y] = edgeMidpoint(points)
    return [[edge.id, { points: points.map(([x,y]) => ({ x,y })), x,y }] as const]
  }))
}

export function edgeMidpoint(points: FlowPoint[]): FlowPoint {
  let longest = -1, mid: FlowPoint = points[0]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const d = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
    if (d > longest) { longest = d; mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
  }
  return mid
}
