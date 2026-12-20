import type { ERRelationInput } from './erRouting'

/** Compact H-tree layout. Alternating the split axis leaves a clear path
 * to each child without giving every internal vertex its own column. */
export function treeCells(ids: string[], relations: ERRelationInput[]) {
  if (ids.length < 12 || relations.length !== ids.length - 1) return
  const children = new Map(ids.map(id => [id, [] as string[]]))
  const parents = new Map<string, string>()
  for (const { srcId, tgtId } of relations) {
    const branch = children.get(srcId)
    if (!branch || branch.length >= 2 || !children.has(tgtId) || parents.has(tgtId)) return
    parents.set(tgtId, srcId)
    branch.push(tgtId)
  }
  const root = ids.find(id => !parents.has(id))!
  const levels = [{ id: root, depth: 0 }]
  // Each child has exactly one parent. A separate cycle cannot be reached from root.
  for (const { id, depth } of levels) {
    for (const child of children.get(id)!.sort()) levels.push({ id: child, depth: depth + 1 })
  }
  const height = levels.at(-1)!.depth
  // Keep the existing arrangement for chains and sparse, unbalanced trees.
  if (levels.length !== ids.length || 2 ** height > ids.length) return
  const cells = new Map([[root, { x: 0, y: 0 }]])
  // An odd number of splits would double only one dimension. Keep the
  // last three levels in a 5×5 square, with the two final leaves extending
  // outward along different axes. The middle column stays free for entry.
  const square = height >= 3 && height % 2 === 1
  for (const { id, depth } of levels) {
    const p = cells.get(id)!, remaining = height - depth
    for (const [i, child] of children.get(id)!.entries()) {
      if (square && remaining === 1) {
        const origin = cells.get(parents.get(parents.get(id)!)!)!
        cells.set(child, i ? { x: p.x, y: p.y + Math.sign(p.y - origin.y) }
          : { x: p.x + Math.sign(p.x - origin.x), y: p.y })
        continue
      }
      const distance = square ? (remaining <= 3 ? 1 : 3 * 2 ** Math.floor((remaining - 4) / 2))
        : 2 ** Math.floor((remaining - 1) / 2)
      const step = (i ? 1 : -1) * distance
      const vertical = (remaining % 2 === 1) !== square
      cells.set(child, vertical ? { x: p.x, y: p.y + step } : { x: p.x + step, y: p.y })
    }
  }
  return cells
}
