import type { DiagramConfig, ShapeView, ViewMode } from '../types/diagram'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface CanvasBox extends Rect {
  id: string
  kind?: string
  locked?: boolean
  row?: number
}
export type Point = { x: number; y: number }
export const center = (b: Rect) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
export const overlap = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y
export const contains = (b: Rect, p: Point) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h
export function union(boxes: Rect[]) {
  if (!boxes.length) return { x: 0, y: 0, w: 1, h: 1 }
  const x = Math.min(...boxes.map(b => b.x)),
    y = Math.min(...boxes.map(b => b.y))
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y }
}
export const coordinate = (v: number) => Math.max(-1e6, Math.min(1e6, Math.round(v * 100) / 100))
export function isPlaced(p?: ShapeView): p is ShapeView & Point {
  return Number.isFinite(p?.x) && Number.isFinite(p?.y)
}
/** Move only the dropped box. Test each obstacle boundary and take the nearest free slot. */
export function clearSlot(rect: Rect, others: Rect[], gap = 18): Point {
  const free = (b: Rect) => others.every(o => !overlap(b, o, gap))
  if (free(rect)) return { x: rect.x, y: rect.y }
  const choices = others.flatMap(o => [
    { ...rect, x: o.x - gap - rect.w },
    { ...rect, x: o.x + o.w + gap },
    { ...rect, y: o.y - gap - rect.h },
    { ...rect, y: o.y + o.h + gap },
  ])
  const distance = (b: Rect) => Math.hypot(b.x - rect.x, b.y - rect.y)
  const { x, y } = choices.sort((a, b) => distance(a) - distance(b)).find(free) ?? rect
  return { x, y }
}
/** Resolve saved positions first. Only new or unlocked automatic items seek free space. */
export function applyPositions<T extends CanvasBox>(config: Pick<DiagramConfig, 'nodes'>, boxes: T[]) {
  const manual = new Map(
    config.nodes.flatMap(n => (isPlaced(n.data.views?.main) ? [[n.id, n.data.views.main] as const] : []))
  )
  if (!manual.size) return boxes
  const fixed = boxes.filter(b => manual.has(b.id)).map(b => ({ ...b, ...manual.get(b.id)! }))
  const free: Rect[] = [...fixed]
  return boxes.map(b => {
    const p = manual.get(b.id)
    if (p) return { ...b, x: p.x, y: p.y }
    const box = { ...b, ...clearSlot(b, free) }
    free.push(box)
    return box
  })
}

/** Return the attachment to the boundary facing another box. */
export function boundary(b: Rect, toward: Point, ellipse = false) {
  const c = center(b),
    dx = toward.x - c.x,
    dy = toward.y - c.y
  const length = ellipse ? Math.hypot(dx / b.w, dy / b.h) : Math.max(Math.abs(dx / b.w), Math.abs(dy / b.h))
  return length ? { x: c.x + dx / (2 * length), y: c.y + dy / (2 * length) } : c
}

export function setViews(
  config: DiagramConfig,
  mode: ViewMode,
  changes: Map<string, ShapeView | undefined>
): DiagramConfig {
  return {
    ...config,
    nodes: config.nodes.map(n => {
      if (!changes.has(n.id)) return n
      const views = { ...n.data.views }
      const next = changes.get(n.id)
      if (next) views[mode] = next
      else delete views[mode]
      return { ...n, data: { ...n.data, views: Object.keys(views).length ? views : undefined } }
    }),
  }
}

export function resetView(config: DiagramConfig, mode: ViewMode, all = false) {
  return setViews(
    config,
    mode,
    new Map(
      config.nodes
        .filter(n => n.data.views?.[mode] && (all || !n.data.views[mode]?.locked))
        .map(n => [n.id, undefined])
    )
  )
}

export type Arrangement = 'centerX' | 'centerY' | 'spaceX' | 'spaceY'
export function arrangeBoxes(boxes: CanvasBox[], action: Arrangement) {
  const result = new Map<string, Point>()
  const axis = action.endsWith('X') ? 'x' : 'y'
  const dim = axis === 'x' ? 'w' : 'h'
  const sorted = [...boxes].sort((a, b) => a[axis] - b[axis])
  if (sorted.length < 2) return result
  const fixed = boxes.find(b => b.locked) ?? boxes[0]
  const gap = Math.max(12, (union(boxes)[dim] - boxes.reduce((s, b) => s + b[dim], 0)) / (boxes.length - 1))
  let cursor = sorted[0][axis]
  for (const b of sorted) {
    const value = action.startsWith('space') ? cursor : center(fixed)[axis] - b[dim] / 2
    if (!b.locked) result.set(b.id, { x: b.x, y: b.y, [axis]: value })
    cursor = (b.locked ? b[axis] : value) + b[dim] + gap
  }
  return result
}

/** Persist automatic neighbours on the first drag so a renderer cannot reshuffle them. */
export function pinBoxes(
  config: DiagramConfig,
  mode: ViewMode,
  boxes: CanvasBox[],
  positions: Map<string, Point>,
  avoid = true
) {
  const views = new Map(config.nodes.map(n => [n.id, n.data.views?.[mode]]))
  const targets = boxes.filter(b => positions.has(b.id) && !b.locked)
  const fixed = boxes.filter(b => !targets.includes(b) && (b.kind !== 'diamond' || isPlaced(views.get(b.id))))
  const moved = targets.map(b => ({ ...b, ...positions.get(b.id)! }))
  let dx = 0,
    dy = 0
  if (avoid && moved.length && fixed.length && moved.some(b => fixed.some(o => overlap(b, o, 10)))) {
    const rect = union(moved),
      slot = clearSlot(rect, fixed, 16)
    dx = slot.x - rect.x
    dy = slot.y - rect.y
  }
  const changes = new Map<string, ShapeView>()
  for (const b of boxes) {
    if (b.row !== undefined) continue
    const prior = views.get(b.id)
    const p = b.locked ? undefined : positions.get(b.id)
    if (b.kind === 'diamond' && !p && !isPlaced(prior)) continue
    const keepWidth = (mode === 'chen' || mode === 'entity') && b.kind === 'rectangle'
    changes.set(b.id, { ...prior, ...(keepWidth && { nodeW: b.w }), x: coordinate(p ? p.x + dx : b.x), y: coordinate(p ? p.y + dy : b.y) })
  }
  return setViews(config, mode, changes)
}
