import type { DiagramConfig } from '../types/diagram'
import type { ERRelationInput } from './erRouting'
import { clearSlot, isPlaced, union, type Point, type Rect } from './canvasGeometry'
import { textWidth } from './diagramGeometry'

type Node = DiagramConfig['nodes'][number]
type Extent = { hw: number; hh: number }
type Centers = Map<string, Point>
type Part = { cells: Centers; w: number; h: number }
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
      clusters.set(id, { hw: w + (group ? 24 : 0), hh: h + (group ? 46 : 0) })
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
    if (rings && cells.size >= 5 && [...cells.keys()].every(id => !byId.get(id)?.data.group)) {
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
    const bounds = union(
      [...centers].map(([id, p]) => {
        const { hw, hh } = sizes.get(id)!
        const title = byId.get(id)?.data.group
        const px = title ? Math.max(24, textWidth(title, 12) / 2 + 20 - hw) : 0
        return { x: p.x - hw - px, y: p.y - hh - (title ? 42 : 0), w: 2 * (hw + px), h: 2 * hh + (title ? 60 : 0) }
      })
    )
    const placed: Centers = new Map()
    shift(placed, centers, -bounds.x, -bounds.y)
    return { cells: placed, w: bounds.w, h: bounds.h }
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
      for (const cols of new Set(n <= 3 ? [1, m, n] : [m, Math.max(2, m - 1), Math.min(n, m + 1)])) {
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
  // Try a few shelf widths and both orientations. Penalise page overflow
  // more than whitespace so the result remains legible at fit-to-page scale.
  parts.sort((a, b) => a[0].w - b[0].w)
  const goal = 1.28
  const total = parts.reduce((s, list) => s + list[0].w * list[0].h, 0)
  let best: Centers | undefined,
    least = Infinity
  for (const aspect of [0.65, 1, goal, 2.25, 3])
    for (const weight of [0.55, 1, 1.5, 2.25, 3]) {
      const chosen = parts.map(variants => {
        const score = (p: Part) => Math.max(p.w, p.h * weight) + 0.2 * (p.w + p.h)
        return variants.reduce((a, b) => (score(a) <= score(b) ? a : b))
      })
      const widest = Math.max(...chosen.map(c => c.w))
      const limit = Math.max(Math.sqrt(total * aspect), widest)
      const centers: Centers = new Map()
      const space = 26
      let width = 0,
        height = 0
      for (let i = 0; i < chosen.length; ) {
        let end = i,
          w = 0,
          h = 0
        while (
          end < chosen.length &&
          (end === i || w + space + chosen[end].w <= limit || (aspect === 3 && parts.length === 2))
        ) {
          w += chosen[end].w + (end === i ? 0 : space)
          h = Math.max(h, chosen[end].h)
          end++
        }
        let x = Math.max(0, widest - w) / 2
        width = Math.max(width, w)
        for (; i < end; i++) {
          const block = chosen[i]
          shift(centers, block.cells, x, height + (h - block.h) / 2)
          x += block.w + space
        }
        height += h + space
      }
      height -= space
      const score = Math.max(width, height * goal) + 0.32 * Math.sqrt(width * height)
      if (score < least) {
        best = centers
        least = score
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
