// Partial manual layouts are supported by the SVG renderer, which fills empty slots.
export function needsErLayout(nodes: { type?: string; data: Record<string, unknown> }[]) {
  const entities = nodes.filter(node => node.type === 'erEntity')
  return entities.length > 0 && !entities.some(({ data }) =>
    (Number.isFinite(data.x) && Number.isFinite(data.y)) ||
    (Number.isFinite(data.row) && Number.isFinite(data.col)))
}
