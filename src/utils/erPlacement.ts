import type { DiagramConfig } from '../types/diagram'
import { isPresetPlacement } from '../data/erPresetPlacement'

// Partial manual layouts are supported by the SVG renderer, which fills empty slots.
export function needsErLayout(nodes: { type?: string; data: Record<string, unknown> }[]) {
  const entities = nodes.filter(node => node.type === 'erEntity')
  return entities.length > 0 && !entities.some(({ data }) =>
    (Number.isFinite(data.x) && Number.isFinite(data.y)) ||
    (Number.isFinite(data.row) && Number.isFinite(data.col)))
}

/** Old built-in examples have fixed grid hints for other notations. Preserve every user-defined route. */
export function canArrangeChen(config: DiagramConfig) {
  if (config.edges.some(e => e.data?.line)) return false
  if (!needsErLayout(config.nodes)) return isPresetPlacement(config)
  return !config.nodes.some(n => n.type === 'erDiamond' && (n.data.x != null || n.data.y != null))
}
