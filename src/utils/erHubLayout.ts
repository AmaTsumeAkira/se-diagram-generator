import { bounds } from './diagramGeometry'
import { erRows } from './erAspect'
import { ER_ENT_H } from './erLayout'
import type { Box } from './erGridLayout'
import type { ERRelationInput } from './erRouting'

type Vertex = {
  id: string
  w: number
  neighbors: Map<Vertex, ERRelationInput[]>
  loop?: ERRelationInput
}
type Arm = { root: Vertex; children: Vertex[]; peer?: Vertex }
type Drawing = { boxes: Map<string, Box>; lines: Map<string, number[][]> }
type Part = Box & { drawing: Drawing }

const byId = (a: Vertex, b: Vertex) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
const cx = (a: Box) => a.x + a.w / 2
const cy = (a: Box) => a.y + a.h / 2
const pitch = 144
const margin = 18
const twinOffset = 36
const put = (drawing: Drawing, node: Vertex, x: number, y: number) => {
  drawing.boxes.set(node.id, { x: x - node.w / 2, y: y - ER_ENT_H / 2, w: node.w, h: ER_ENT_H })
}

// Each first-level neighbor owns a branch. A link between siblings closes a
// triangle on their row. Graphs with shared grandchildren need general routing.
function branches(hub: Vertex) {
  const claimed = new Set<Vertex>()
  const arms: Arm[] = []
  for (const root of hub.neighbors.keys()) {
    const arm: Arm = { root, children: [] }
    for (const [other, links] of root.neighbors) {
      if (other === hub) continue
      if (links.length !== 1) return
      if (hub.neighbors.has(other)) {
        if (arm.peer) return
        arm.peer = other
      } else {
        if (claimed.has(other) || arm.children.length >= 2) return
        claimed.add(other)
        arm.children.push(other)
      }
    }
    arm.children.sort(byId)
    for (const child of arm.children) {
      for (const [v, links] of child.neighbors)
        if (links.length !== 1 || (v !== root && !arm.children.includes(v))) return
    }
    arms.push(arm)
  }
  return arms.sort((a, b) => byId(a.root, b.root))
}

// Size the parent to expose each vertical port on both boxes. A wide
// relationship needs room between siblings, ordinary neighbors only a gutter.
function row(parent: Vertex, children: Vertex[], span: number) {
  let x = 0
  const offsets = children.map((child, i) => {
    if (i) x += child.neighbors.has(children[i - 1]) ? span : 24
    x += child.w
    return x - child.w / 2
  })
  return children.map((child, i) => {
    const dx = offsets[i] - x / 2
    const twin = parent.neighbors.get(child)!.length === 2
    const reach = twin ? Math.abs(dx) + twinOffset : Math.abs(dx) - child.w / 2 + margin
    parent.w = Math.max(parent.w, 2 * (reach + margin))
    return { child, dx }
  })
}

function placeHub(hub: Vertex, arms: Arm[], drawing: Drawing, span: number) {
  const outer = new Map(arms.map(a => [a.root, row(a.root, a.children, span)]))
  // Keep a pair of related siblings on the same row. The two side slots
  // are best used by terminals, leaving a clear second tier for descendants.
  const sideCount = arms.length === 3 && !arms.some(a => a.children.length || a.root.loop) ? 1 : 2
  const sides = arms.filter(a => !a.peer && a.children.length < 2 && hub.neighbors.get(a.root)!.length === 1)
    .sort((a, b) => Number(!!b.root.loop) - Number(!!a.root.loop) || a.children.length - b.children.length)
    .slice(0, sideCount)
  if (sides.length < sideCount) return false
  const pending = arms.filter(a => !sides.includes(a))
  const rows: Vertex[][] = [[], []]
  const levels = [0, 0]
  const priority = (a: Arm) => (a.peer ? 4 : 0) + a.children.length + Number(!!a.root.loop) +
    (hub.neighbors.get(a.root)!.length === 2 ? 3 : 0)
  const taken = new Set<Vertex>()
  for (const arm of pending.sort((a, b) => priority(b) - priority(a))) {
    if (taken.has(arm.root)) continue
    const group = arm.peer ? [arm.root, arm.peer] : [arm.root]
    const k = rows[0].length === rows[1].length ? Number(levels[0] > levels[1]) : Number(rows[0].length > rows[1].length)
    if (rows[k].length + group.length > 3) return false
    rows[k].push(...group)
    for (const v of group) {
      taken.add(v)
      levels[k] += Number(!!outer.get(v)?.length || !!v.loop)
    }
  }
  if (!rows[1].length && sides.every(a => a.root.loop)) rows.reverse()
  for (const [k, members] of rows.entries()) {
    // A longer middle arm makes a symmetric third column in a three-way fan.
    if (members.length === 3 && !members[0].neighbors.has(members[1])) {
      members.unshift(members.pop()!)
    }
    const sign = k ? 1 : -1
    for (const { child, dx } of row(hub, members, span)) {
      put(drawing, child, dx, sign * pitch)
      for (const v of outer.get(child)!) put(drawing, v.child, dx + v.dx, sign * 2 * pitch)
    }
  }
  if (hub.w > 360) return false
  put(drawing, hub, 0, 0)
  for (const [i, side] of sides.entries()) {
    const sign = i ? 1 : -1
    const x = sign * (hub.w / 2 + span + side.root.w / 2)
    put(drawing, side.root, x, 0)
    const leaf = side.children[0]
    if (leaf) put(drawing, leaf, x + sign * (side.root.w / 2 + span + leaf.w / 2), 0)
  }
  return true
}

function connect(part: Vertex[], drawing: Drawing) {
  const { boxes, lines } = drawing
  for (const v of part) {
    const a = boxes.get(v.id)!
    if (v.loop) {
      // An external U keeps the two role labels on separate legs.
      const x = cx(a), sign = cy(a) > 0 ? 1 : -1
      const y = cy(a) + sign * a.h / 2, tip = y + sign * 80
      lines.set(v.loop.id, [[x - 60, y], [x - 60, tip], [x + 60, tip], [x + 60, y]])
    }
    for (const [other, links] of v.neighbors) {
      if (byId(v, other) > 0) continue
      const b = boxes.get(other.id)!
      for (const [i, link] of links.entries()) {
        let p: number[], q: number[]
        if (a.y === b.y) {
          if (links.length > 1) return false
          const sign = Math.sign(b.x - a.x)
          p = [cx(a) + sign * a.w / 2, cy(a)]
          q = [cx(b) - sign * b.w / 2, cy(b)]
        } else {
          const sign = Math.sign(b.y - a.y)
          const min = Math.max(a.x, b.x) + margin, max = Math.min(a.x + a.w, b.x + b.w) - margin
          const leaf = Math.abs(cy(a)) > Math.abs(cy(b)) ? a : b
          const x = links.length === 2 ? cx(leaf) + (i ? twinOffset : -twinOffset) : Math.max(min, Math.min(max, cx(leaf)))
          if (x < min || x > max) return false
          p = [x, cy(a) + sign * a.h / 2]
          q = [x, cy(b) - sign * b.h / 2]
        }
        lines.set(link.id, link.srcId === v.id ? [p, q] : [q, p])
      }
    }
  }
  return true
}

/** A straight-line candidate for small diagrams with one or more local hubs. */
export function hubGrid(widths: Map<string, number>, relations: ERRelationInput[], span: number): Drawing | undefined {
  const vertices = new Map<string, Vertex>()
  for (const [id, w] of widths) vertices.set(id, { id, w, neighbors: new Map() })
  for (const rel of relations) {
    const a = vertices.get(rel.srcId), b = vertices.get(rel.tgtId)
    if (!a || !b) return
    if (a === b) {
      if (a.loop) return
      a.loop = rel
      a.w = Math.max(a.w, 144)
    } else {
      const links = a.neighbors.get(b) ?? []
      if (links.length >= 2) return
      links.push(rel)
      a.neighbors.set(b, links)
      b.neighbors.set(a, links)
    }
  }
  const sorted = [...vertices.values()].sort((a, b) => b.neighbors.size - a.neighbors.size || byId(a, b))
  if (sorted[0].neighbors.size < 3 || sorted[0].neighbors.size > 8) return
  const seen = new Set<Vertex>()
  const parts: Part[] = []
  for (const hub of sorted) {
    if (seen.has(hub)) continue
    const part = [hub]
    seen.add(hub)
    for (const v of part) for (const next of v.neighbors.keys()) {
      if (!seen.has(next)) { seen.add(next); part.push(next) }
    }
    const drawing: Drawing = { boxes: new Map(), lines: new Map() }
    if (part.length <= 3) {
      if (part.length === 3 && part.some(v => v.neighbors.size !== 1 && v !== hub)) return
      put(drawing, hub, 0, 0)
      for (const [i, v] of [...hub.neighbors.keys()].sort(byId).entries())
        put(drawing, v, (i ? -1 : 1) * (v.w / 2 + hub.w / 2 + span), 0)
    } else {
      const arms = branches(hub)
      if (!arms || hub.loop || !placeHub(hub, arms, drawing, span)) return
    }
    if (drawing.boxes.size !== part.length || !connect(part, drawing)) return
    const extent = bounds(part.map(v => {
      const box = drawing.boxes.get(v.id)!
      if (!v.loop) return box
      return { ...box, y: box.y - (cy(box) > 0 ? 0 : 100), h: box.h + 100 }
    }))
    parts.push({ ...extent, drawing })
  }
  const loose = parts.filter(p => !p.drawing.lines.size)
  const loops = parts.filter(p => p.drawing.lines.size && p.drawing.boxes.size === 1)
  const groups = parts.filter(p => p.drawing.boxes.size > 1)
  if (loops.length) groups.push(arrange(loops, 32, loops.length <= 2 ? [0] : undefined))
  groups.sort((a, b) => b.w * b.h - a.w * a.h)
  if (loose.length < 3) return arrange([...groups, ...loose], 44).drawing
  // Unlinked tables form a separate band below the connected components.
  const main = arrange(groups, 44, groups.length === 2 && loops.length ? [Infinity] : undefined)
  const shelf = arrange(loose, 24, [main.w + 144])
  return arrange([main, shelf], 44, [0]).drawing
}

/** Translate the complete boxes, wires and loop margins as one unit. */
function arrange(parts: Part[], gap: number, limits?: number[]): Part {
  const output: Drawing = { boxes: new Map(), lines: new Map() }
  const { offsets } = erRows(parts, gap, limits)
  for (const [i, part] of parts.entries()) {
    const dx = 60 + offsets[i].x - part.x, dy = 60 + offsets[i].y - part.y
    for (const [id, box] of part.drawing.boxes) output.boxes.set(id, { ...box, x: box.x + dx, y: box.y + dy })
    for (const [id, line] of part.drawing.lines) output.lines.set(id, line.map(([x, y]) => [x + dx, y + dy]))
  }
  const size = bounds(parts.map((p, i) => ({ ...offsets[i], w: p.w, h: p.h })))
  return { ...size, x: 60, y: 60, drawing: output }
}

/** Move each port with its owner. Retain straight lanes where the two faces
 * still overlap. The caller rechecks every label and obstacle before use. */
export function fitHubPorts(layout: Drawing, placed: Map<string, Box>, links: ERRelationInput[]) {
  for (const link of links) {
    const a = placed.get(link.srcId)!, b = placed.get(link.tgtId)!
    const oldA = layout.boxes.get(link.srcId)!, oldB = layout.boxes.get(link.tgtId)!
    if (oldA.w !== a.w || oldB.w !== b.w) return false
    const line = layout.lines.get(link.id)!
    if (a === b) {
      layout.lines.set(link.id, line.map(([x, y]) => [x + a.x - oldA.x, y + a.y - oldA.y]))
      continue
    }
    const vertical = line[0][0] === line[1][0]
    const from = [line[0][0] + a.x - oldA.x, line[0][1] + a.y - oldA.y]
    const to = [line[1][0] + b.x - oldB.x, line[1][1] + b.y - oldB.y]
    const axis = vertical ? 0 : 1
    const min = (vertical ? Math.max(a.x, b.x) : Math.max(a.y, b.y)) + 8
    const max = (vertical ? Math.min(a.x + a.w, b.x + b.w) : Math.min(a.y + a.h, b.y + b.h)) - 8
    if (min <= max) {
      from[axis] = to[axis] = Math.max(min, Math.min(max, (from[axis] + to[axis]) / 2))
      layout.lines.set(link.id, [from, to])
    } else {
      const mid = (from[1 - axis] + to[1 - axis]) / 2
      const bend = (p: number[]) => vertical ? [p[0], mid] : [mid, p[1]]
      layout.lines.set(link.id, [from, bend(from), bend(to), to])
    }
  }
  layout.boxes = placed
  return true
}
