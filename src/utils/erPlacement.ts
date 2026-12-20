import type { DiagramConfig } from '../types/diagram'
import { isPresetPlacement } from '../data/erPresetPlacement'
import { erGroupRegions } from './diagramGeometry'
import { ER_ENT_H, estimateEntityWidth } from './erLayout'

// Partial manual layouts are supported by the SVG renderer, which fills empty slots.
export function needsErLayout(nodes: { type?: string; data: Record<string, unknown> }[]) {
  if (nodes.some(n => (n.data.views as { chen?: unknown } | undefined)?.chen)) return false
  const entities = nodes.filter(node => node.type === 'erEntity')
  return entities.length > 0 && !entities.some(({ data }) =>
    (Number.isFinite(data.x) && Number.isFinite(data.y)) ||
    (Number.isFinite(data.row) && Number.isFinite(data.col)))
}

// Older center-based layouts scattered disconnected group members across the grid.
// Reflow only complete placements whose frame encloses an unrelated connected table.
function hasSplitGroup({ nodes, edges }: DiagramConfig) {
  const entities = nodes.filter(n => n.type === 'erEntity')
  if (!entities.some(n => n.data.group) ||
      entities.some(({ data }) => !Number.isFinite(data.x) || !Number.isFinite(data.y))) return false
  const connected = new Set(edges.flatMap(e => [e.source, e.target]))
  const boxes = entities.map(({ id, data }) => ({
    group: data.group, connected: connected.has(id), x: data.x!, y: data.y!,
    w: estimateEntityWidth(data.label, data.fontSize), h: ER_ENT_H,
  }))
  return erGroupRegions(boxes).some(({ frame, members, intruders }) =>
    members.length > 1 && members.some(b => !b.connected) && intruders.some(b => b.connected &&
      b.x > frame.x && b.x + b.w < frame.x + frame.w &&
      b.y > frame.y && b.y + b.h < frame.y + frame.h))
}

/** Preserve explicit routes and card positions, even on legacy diagrams. */
export function canArrangeChen(config: DiagramConfig) {
  if (config.nodes.some(n => n.data.views?.chen)) return false
  if (config.edges.some(e => e.data?.line || e.data?.sourceCardAt || e.data?.targetCardAt)) return false
  if (!needsErLayout(config.nodes)) return isPresetPlacement(config) || hasSplitGroup(config)
  return !config.nodes.some(n => n.type === 'erDiamond' && (n.data.x != null || n.data.y != null))
}
