import { applyPositions } from './canvasGeometry'
import type { DiagramConfig } from '../types/diagram'
import { layeredLayoutOf } from './layout'
import { textWidth } from './diagramGeometry'

/** Shared compartments and ranks for the preview, PNG and editable draw.io cells. */
export function classLayout(nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges']) {
  const geo = nodes.map(node => {
    const attrs = node.data.attributes as string[] || []
    const methods = node.data.methods as string[] || []
    const stereotype = node.data.stereotype as string ||
      (node.type === 'interface' ? 'interface' : node.type === 'enum' ? 'enumeration' : undefined)
    const attrH = Math.max(attrs.length * 18 + 8, 30)
    const methodH = Math.max(methods.length * 18 + 8, 30)
    const headerH = stereotype ? 36 : 26
    const memberWidth = [...attrs, ...methods].reduce((w, line) => Math.max(w, textWidth(line, 11)), 0)
    const w = Math.max(180, Math.ceil(Math.max(
      memberWidth, textWidth(node.data.label || '', 12), textWidth(stereotype || '', 12),
    )) + 24)
    return { node, attrs, methods, stereotype, attrH, methodH, headerH, w, h: headerH + attrH + methodH }
  })
  // Associations affect sibling order. Only inheritance and implementation set depth.
  const rankEdges = edges.filter(e => ['inheritance', 'implementation'].includes(String(e.data?.relationType)))
  const layout = layeredLayoutOf(
    geo.map(({ node, w, h }) => ({ id: node.id, w, h })), edges,
    { hGap: edges.some(e => e.source === e.target) ? 115 : 70, vGap: 90, startX: 100, startY: 60, rankEdges },
  )
  return applyPositions({ nodes }, geo.map(g => ({ ...g, id: g.node.id, ...layout.get(g.node.id)! })))
}
