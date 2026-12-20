import type { AttributeOffset, AttributeTarget, DiagramConfig } from '../types/diagram'

type Nodes = DiagramConfig['nodes']
type Movable = { attributeOffset?: AttributeOffset }
export type AttributeMove = AttributeTarget & { delta: AttributeOffset }

// Compare the structure independently of manual positions. A gesture must not
// reset zoom, re-run layout search, or discard edits still in the form.
export function attributeStructure(value: unknown) {
  return JSON.stringify(value, (key, item) => key === 'attributeOffset' || key === 'views' ? undefined : item)
}

export function hasAttributeMoves(nodes: Nodes) {
  return nodes.some(({ data }) => !data.views?.attribute?.locked &&
    (data.attributeOffset || data.views?.attribute?.x != null || data.fields?.some(f => f.attributeOffset)))
}

function shifted<T extends Movable>(item: T, delta?: AttributeOffset): T {
  if (!delta && !item.attributeOffset) return item
  const copy = { ...item }
  const sum = (axis: keyof AttributeOffset) => {
    const n = (item.attributeOffset?.[axis] ?? 0) + (delta?.[axis] ?? 0)
    return Math.max(-1_000_000, Math.min(1_000_000, Math.round(n * 100) / 100))
  }
  const offset = { x: sum('x'), y: sum('y') }
  if (delta && (offset.x || offset.y)) copy.attributeOffset = offset
  else delete copy.attributeOffset
  return copy
}

export function moveAttribute(nodes: Nodes, move: AttributeMove): Nodes {
  return nodes.map(node => {
    if (node.id !== move.id) return node
    if (move.field === undefined) return { ...node, data: shifted(node.data, move.delta) }
    if (!node.data.fields?.[move.field]) return node
    const fields = node.data.fields.map((f, i) => i === move.field ? shifted(f, move.delta) : f)
    return { ...node, data: { ...node.data, fields } }
  })
}

export function resetAttributeMoves(nodes: Nodes): Nodes {
  return nodes.map(node => {
    let data = shifted(node.data)
    if (data.views?.attribute?.x != null) {
      const views = { ...data.views }
      const attribute = { ...views.attribute }
      delete attribute.x
      delete attribute.y
      if (Object.keys(attribute).length) views.attribute = attribute
      else delete views.attribute
      data = { ...data, views: Object.keys(views).length ? views : undefined }
    }
    if (data.fields?.some(f => f.attributeOffset)) {
      return { ...node, data: { ...data, fields: data.fields.map(f => shifted(f)) } }
    }
    return data === node.data ? node : { ...node, data }
  })
}
