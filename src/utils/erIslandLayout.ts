import { erFootprint, erRows } from './erAspect'
import type { DiagramConfig } from '../types/diagram'
import type { ERRelationInput } from './erRouting'
import { clearSlot, isPlaced, union, type Point, type Rect } from './canvasGeometry'
import { textWidth } from './diagramGeometry'

type Node = DiagramConfig['nodes'][number]
type Extent = { hw: number; hh: number }
type Centers = Map<string, Point>
type Part = { cells: Centers; w: number; h: number; obstacles: Rect[] }
const shift = (map: Centers, other: Centers, dx: number, dy: number) => {
  for (const [id, p] of other) map.set(id, { x: p.x + dx, y: p.y + dy })
}

/** Measure each connected component independently. A center in another component
 * must not consume a whole extra row or column in this component. */
export function compactIslands(
  nodes: Node[],
  relations: ERRelationInput[],
  sizes: Map<string, Extent>,
  gapX: number,
  gapY: number,
  rings = false
) {
  if (!nodes.length || nodes.length > 160) return
  const byId = new Map(nodes.map(n => [n.id, n]))
  const adj = new Map(nodes.map(n => [n.id, new Set<string>()]))
  const groups = new Map<string, string[]>()
  for (const n of nodes)
    if (n.data.group) {
      const members = groups.get(n.data.group) ?? []
      members.push(n.id)
      groups.set(n.data.group, members)
    }
  for (const { srcId: a, tgtId: b } of relations)
    if (a !== b) {
      if (!adj.has(a) || !adj.has(b)) return
      adj.get(a)!.add(b)
      adj.get(b)!.add(a)
    }
  const degree = (id: string) => adj.get(id)!.size
  const visited = new Set<string>()
  const parts: Part[][] = []
  const attached = new Map<string, string[]>()
  for (const ids of groups.values()) {
    const linked = ids.filter(degree)
    if (linked.length > 1) return // defer complex group boundaries to the general placement solver
    const owner = linked[0] ?? ids[0]
    const extra = ids.filter(id => id !== owner)
    if (extra.length) attached.set(owner, extra)
    for (const id of extra) visited.add(id)
  }

  function measure(cells: Centers, horizontal = false) {
    const clusters = new Map<string, Extent>()
    for (const id of cells.keys()) {
      const group = byId.get(id)?.data.group
      const members = [id, ...(attached.get(id) ?? [])].map(k => sizes.get(k)!)
      const w = Math.max(...members.map(m => m.hw), group ? textWidth(group, 12) / 2 : 0)
      // Attached tables extend down into their own empty column. Only the
      // first table sets row pitch, the full column counts in final bounds.
      const h = horizontal ? Math.max(...members.map(m => m.hh)) : members[0].hh
      clusters.set(id, { hw: w + (group ? (rings ? 54 : 26) : 0), hh: h + (group ? 46 : 0) })
    }
    function coords(axis: 'x' | 'y', dim: 'hw' | 'hh', gap: number) {
      const radii = new Map<number, number>()
      for (const [id, p] of cells) radii.set(p[axis], Math.max(radii.get(p[axis]) ?? 0, clusters.get(id)![dim]))
      let cursor = 0
      for (const k of [...radii.keys()].sort((a, b) => a - b)) {
        const r = radii.get(k)!
        radii.set(k, cursor + r)
        cursor += 2 * r + gap
      }
      return radii
    }
    const xs = coords('x', 'hw', gapX),
      ys = coords('y', 'hh', gapY)
    const centers: Centers = new Map()
    for (const [id, p] of cells) {
      const x = xs.get(p.x)!,
        y = ys.get(p.y)!
      centers.set(id, { x, y })
      let end = horizontal ? x + sizes.get(id)!.hw : y + sizes.get(id)!.hh
      for (const extra of attached.get(id) ?? []) {
        const r = sizes.get(extra)![horizontal ? 'hw' : 'hh']
        centers.set(extra, horizontal ? { x: end + 18 + r, y } : { x, y: end + 18 + r })
        end += 18 + 2 * r
      }
    }
    // In a hub, centre paired satellites over the hub. Two short diagonals
    // use the empty middle of the row without reserving two extra columns.
    if (rings && cells.size === nodes.length && cells.size >= 5 && [...cells.keys()].every(id => !byId.get(id)?.data.group)) {
      const hub = [...cells.keys()].find(id => degree(id) === cells.size - 1)
      if (hub) {
        const mid = centers.get(hub)!
        for (const y of new Set([...centers.values()].map(p => p.y))) {
          if (y === mid.y) continue
          const row = [...centers].filter(([, p]) => p.y === y).sort((a, b) => a[1].x - b[1].x)
          if (row.length !== 2) continue
          const dx = (sizes.get(row[0][0])!.hw + sizes.get(row[1][0])!.hw + gapX) / 2
          row[0][1].x = mid.x - dx
          row[1][1].x = mid.x + dx
        }
      }
    }
    const obstacles: Rect[] = []
    const grouped = new Map<string, Rect[]>()
    for (const [id, p] of centers) {
      const { hw, hh } = sizes.get(id)!
      const box = { x: p.x - hw, y: p.y - hh, w: 2 * hw, h: 2 * hh }
      const title = byId.get(id)!.data.group
      if (!title) obstacles.push(box)
      else {
        const members = grouped.get(title) ?? []
        members.push(box)
        grouped.set(title, members)
      }
    }
    for (const [title, members] of grouped) {
      const b = union(members)
      const pad = rings ? 15 : 26, top = rings ? 40 : 52
      const w = Math.max(b.w + 2 * pad, textWidth(title, 12) + 40)
      obstacles.push({ x: b.x + (b.w - w) / 2, y: b.y - top, w, h: b.h + top + pad })
    }
    const bounds = union(obstacles)
    const placed: Centers = new Map()
    shift(placed, centers, -bounds.x, -bounds.y)
    // Reserve each relation corridor as well as the boxes on either end.
    for (const [id, p] of centers) for (const other of adj.get(id)!) {
      const q = centers.get(other)
      if (id >= other || !q) continue
      obstacles.push({ x: Math.min(p.x, q.x) - 32, y: Math.min(p.y, q.y) - 20,
        w: Math.abs(p.x - q.x) + 64, h: Math.abs(p.y - q.y) + 40 })
    }
    for (const o of obstacles) { o.x -= bounds.x; o.y -= bounds.y }
    return { cells: placed, w: bounds.w, h: bounds.h, obstacles }
  }

  for (const { id } of nodes) {
    if (visited.has(id)) continue
    const part = [id]
    visited.add(id)
    for (const k of part)
      for (const other of adj.get(k)!)
        if (!visited.has(other)) {
          visited.add(other)
          part.push(other)
        }
    const hub = part.reduce((a, b) => (degree(a) >= degree(b) ? a : b))
    const n = part.length
    const variants: Centers[] = []
    if (degree(hub) <= 2 && (n === 1 || part.some(k => degree(k) === 1))) {
      const order = [part.find(k => degree(k) === 1) ?? hub]
      const seen = new Set(order)
      for (const k of order)
        for (const other of adj.get(k)!)
          if (!seen.has(other)) {
            order.push(other)
            seen.add(other)
          }
      const m = Math.ceil(Math.sqrt(n))
      const columns = n === 2 ? [2] : Array.from({ length: Math.min(n, m + 2) }, (_, i) => i + 1)
      for (const cols of columns) {
        variants.push(
          new Map(
            order.map((k, i) => {
              const y = Math.floor(i / cols)
              return [k, { x: y % 2 ? cols - 1 - (i % cols) : i % cols, y }]
            })
          )
        )
      }
    } else if (degree(hub) === n - 1 && n <= 9 && part.every(k => k === hub || degree(k) === 1)) {
      const leaves = [...adj.get(hub)!].sort((a, b) => Number(attached.has(b)) - Number(attached.has(a)))
      const slots = [
        [1, 0],
        [0, -1],
        [0, 1],
        [-1, 0],
        [-1, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
      ]
      for (const flip of [false, true]) {
        const cells: Centers = new Map([[hub, { x: 0, y: 0 }]])
        leaves.forEach((k, i) => {
          const [x, y] = slots[i]
          cells.set(k, flip ? { x: y, y: x } : { x, y })
        })
        variants.push(cells)
      }
      // A three-way junction may also run horizontally. An attached
      // module on its right can then share a row with the other leaves.
      if (leaves.length === 3) {
        for (const dy of [-1, 1]) variants.push(new Map([
          [hub, { x: 0, y: 0 }], [leaves[0], { x: 1, y: 0 }],
          [leaves[1], { x: -1, y: 0 }], [leaves[2], { x: 0, y: dy }],
        ]))
      }
    } else return
    const variantsMeasured: Part[] = []
    for (const cells of variants) {
      const anchors = [...cells].filter(([k]) => attached.has(k))
      const free = (axis: 'x' | 'y') =>
        anchors.every(
          ([, p]) =>
            ![...cells.values()].some(q => (axis === 'x' ? q.y === p.y && q.x > p.x : q.x === p.x && q.y > p.y))
        )
      if (free('y')) variantsMeasured.push(measure(cells))
      if (anchors.length && free('x')) {
        // A linked group above its neighbours leaves the group title clear.
        const up = anchors.every(([, p]) => p.y > 0)
        variantsMeasured.push(
          measure(up ? new Map([...cells].map(([k, p]) => [k, { x: p.x, y: -p.y }])) : cells, true)
        )
      }
    }
    if (!variantsMeasured.length) return
    parts.push(variantsMeasured)
  }
  parts.sort((a, b) => a[0].w - b[0].w)
  const space = 22
  let best: Centers | undefined, least = Infinity
  function pack(chosen: Part[]) {
    const { offsets, score } = erRows(chosen, space, chosen.length <= 2 ? [0, Infinity] : undefined)
    if (score >= least) return
    const centers: Centers = new Map()
    chosen.forEach((part, i) => shift(centers, part.cells, offsets[i].x, offsets[i].y))
    best = centers
    least = score
  }
  // Slide a second module into the free corners of the first. Only
  // consider offsets at which the horizontal overlap of two boxes changes.
  function nest(a: Part, b: Part) {
    const shifts = new Set([0, a.w - b.w, (a.w - b.w) / 2])
    // Keep field columns aligned across modules so A4 cuts can fall
    // between complete orbits. Table rows can interleave more freely.
    if (!rings) {
      for (const u of a.obstacles) for (const v of b.obstacles) {
        shifts.add(u.x + u.w + space - v.x)
        shifts.add(u.x - v.x - v.w - space)
      }
    }
    for (const dx of shifts) {
      const w = Math.max(a.w, dx + b.w) - Math.min(0, dx)
      if (w > least || dx >= a.w || dx + b.w <= 0) continue
      let dy = 0
      for (const u of a.obstacles) for (const v of b.obstacles) {
        if (v.x + dx < u.x + u.w + space && v.x + dx + v.w + space > u.x) {
          dy = Math.max(dy, u.y + u.h + space - v.y)
        }
      }
      if (dy >= a.h || w * Math.max(a.h, dy + b.h) > Math.max(a.w, b.w) * (a.h + b.h + space)) continue
      const score = erFootprint(w, Math.max(a.h, dy + b.h))
      if (score >= least) continue
      const centers: Centers = new Map()
      shift(centers, a.cells, Math.max(0, -dx), 0)
      shift(centers, b.cells, Math.max(0, dx), dy)
      best = centers
      least = score
    }
  }
  // Try forest combinations exactly for small inputs. For many components
  // limit the number of candidates to keep edits responsive.
  if (parts.length === 1) for (const p of parts[0]) pack([p])
  else if (parts.length === 2) {
    for (const a of parts[0]) for (const b of parts[1]) {
      pack([a, b])
      if (nodes.length <= 20) {
        nest(a, b)
        nest(b, a)
      }
    }
  } else {
    for (const weight of [0.55, 1, 1.5, 2.25, 3]) {
      const chosen = parts.map(variants => {
        const score = (p: Part) => Math.max(p.w, p.h * weight) + 0.2 * (p.w + p.h)
        return variants.reduce((a, b) => (score(a) <= score(b) ? a : b))
      })
      pack(chosen)
    }
  }
  return best
}

/** On schema refresh, place the retained entity centres before reserving
 * relation corridors. A new table must clear the entire field orbit of each
 * neighbour, including fields the user moved outside the automatic ellipse. */
export function retainedOrbits(
  nodes: Node[],
  sizes: Map<string, Extent>,
  positions: Map<string, Point & { w: number; h: number }>,
  relations: ERRelationInput[]
) {
  if (!nodes.some(n => isPlaced(n.data.views?.attribute))) return
  const result: Centers = new Map()
  const occupied: Rect[] = []
  const added: Node[] = []
  const envelope = (node: Node, c: Point) => {
    const r = sizes.get(node.id)!
    const offsets = node.data.fields?.flatMap(f => (f.attributeOffset ? [f.attributeOffset] : [])) ?? []
    const hw = r.hw + Math.max(0, ...offsets.map(p => Math.abs(p.x)))
    const hh = r.hh + Math.max(0, ...offsets.map(p => Math.abs(p.y)))
    return { x: c.x - hw, y: c.y - hh, w: 2 * hw, h: 2 * hh }
  }
  for (const n of nodes) {
    const view = n.data.views?.attribute
    if (!isPlaced(view)) {
      added.push(n)
      continue
    }
    const { w, h } = positions.get(n.id)!
    const c = { x: view.x + w / 2, y: view.y + h / 2 }
    result.set(n.id, c)
    occupied.push(envelope(n, c))
  }
  const neighbours = new Map(nodes.map(n => [n.id, [] as string[]]))
  for (const { srcId, tgtId } of relations) {
    neighbours.get(srcId)?.push(tgtId)
    neighbours.get(tgtId)?.push(srcId)
  }
  for (const n of added) {
    const linked = neighbours.get(n.id)!.flatMap(id => (result.has(id) ? [result.get(id)!] : []))
    const { x, y, w, h } = positions.get(n.id)!
    const c = linked.length
      ? {
          x: linked.reduce((sum, p) => sum + p.x, 0) / linked.length,
          y: linked.reduce((sum, p) => sum + p.y, 0) / linked.length,
        }
      : { x: x + w / 2, y: y + h / 2 }
    const bounds = envelope(n, c)
    const slot = clearSlot(bounds, occupied, 50)
    result.set(n.id, { x: slot.x + bounds.w / 2, y: slot.y + bounds.h / 2 })
    occupied.push({ ...bounds, ...slot })
  }
  return result
}

/** Wide table boxes fit more naturally in side columns than in two long
 * rows. Keep one or two neighbours above and below the hub and route the
 * side branches through separate vertical lanes in order of distance. */
export function tableStar(boxes: Map<string, Rect>, relations: ERRelationInput[]) {
  if (relations.length < 9 || boxes.size !== relations.length + 1) return
  const first = relations[0]
  const hub = [first.srcId, first.tgtId].find(id =>
    relations.every(r => (r.srcId === id) !== (r.tgtId === id)))
  if (!hub || !boxes.has(hub)) return
  const leaves = relations.map(r => r.srcId === hub ? r.tgtId : r.srcId)
  if (new Set(leaves).size !== leaves.length || !leaves.every(id => boxes.has(id))) return
  const root = boxes.get(hub)!
  const width = Math.max(...leaves.map(id => boxes.get(id)!.w))
  const height = Math.max(...leaves.map(id => boxes.get(id)!.h))
  const caption = Math.max(...relations.map(r => textWidth(r.label, 12)))
  const candidate = (top: number) => {
    const n = Math.ceil(leaves.length / 2) - top
    const reach = Math.max(root.w / 2, top === 1 ? width / 2 : width + 10)
    const channel = reach + 84 + caption + Math.floor(n / 2) * 26
    const w = 2 * (channel + width)
    const h = Math.max(n * (height + 22) - 22, root.h + 2 * (height + 72))
    return { top, reach, channel, score: erFootprint(w, h) }
  }
  const { top, reach, channel } = [candidate(1), candidate(2)].reduce((a,b) => a.score <= b.score ? a : b)
  const centers: Centers = new Map([[hub, { x: 0, y: 0 }]])
  const routes = []
  const mids = new Map<string, number[]>()
  for (const [i, leaf] of leaves.entries()) {
    const r = relations[i], box = boxes.get(leaf)!
    const sign = i % 2 ? 1 : -1
    const row = Math.floor(i / 2)
    let points: number[][]
    if (row < top) {
      const side = top === 1 ? 0 : row ? 1 : -1
      const port = side * (Math.min(root.w / 2, box.w) - 12)
      centers.set(leaf, { x: side * (box.w / 2 + 10), y: sign * ((root.h + box.h) / 2 + 72) })
      points = [[port, sign * root.h / 2], [port, sign * (root.h / 2 + 72)]]
    } else {
      const count = Math.ceil((leaves.length - i % 2) / 2) - top
      const j = row - top
      const offset = j - (count - 1) / 2
      const y = offset * (height + 22)
      const port = offset * (root.h - 20) / (count - 1)
      const lane = sign * (reach + 22 + Math.min(j, count - j - 1) * 26)
      centers.set(leaf, { x: sign * (channel + box.w / 2), y })
      points = [[sign * root.w / 2, port]]
      if (offset) points.push([lane, port], [lane, y])
      points.push([sign * channel, y])
    }
    // Put both multiplicities and the verb on the clear terminal leg.
    // The short parallel segments by the central table have no label room.
    const [x, y] = points.at(-2)!, [u, v] = points.at(-1)!
    mids.set(r.id, [(x + u) / 2, (y + v) / 2])
    const nearHub = x === u ? { x: x - 14, y: y + sign * 18 + 4 } : { x: x + sign * 14, y: y - 10 }
    const nearLeaf = x === u ? { x: u - 14, y: v - sign * 18 + 4 } : { x: u - sign * 14, y: v - 10 }
    routes.push(r.srcId === hub
      ? { id: r.id, points, srcCardAt: nearHub, tgtCardAt: nearLeaf }
      : { id: r.id, points: points.reverse(), srcCardAt: nearLeaf, tgtCardAt: nearHub })
  }
  return { centers, routes, mids }
}
