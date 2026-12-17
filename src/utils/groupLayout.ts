import type { DiagramConfig } from '../types/diagram'
import { buildExportGroups, unlinkedEllipses } from './exportGroups'
import { bounds, fontSize, textWidth } from './diagramGeometry'

type DNode = DiagramConfig['nodes'][number]
export type GroupType = 'entity' | 'usecase'

/** One placement for the interactive canvas and the full/split SVG and PNG exports. */
export function groupLayout(type: GroupType, config: DiagramConfig) {
  const all = buildExportGroups(type, config.nodes, config.edges)
  const groups = all.filter(g => g.owner)
  const useCase = type === 'usecase'
  const cols = Math.max(1, Math.ceil(Math.sqrt(groups.length)))
  const labelWidth = (n: DNode) => textWidth(n.data.label || '', fontSize(n.data))
  const radius = (node: DNode) => Math.ceil(labelWidth(node) / 2) + (useCase ? 18 : 14)
  const rx = Math.max(useCase ? 55 : 45, ...all.flatMap(g => g.children.map(radius)))
  const ry = useCase ? 15 : 18
  const count = Math.max(1, ...groups.map(g => g.children.length))
  const ownerW = Math.max(useCase ? 55 : 90, ...groups.map(g => labelWidth(g.owner!) + (useCase ? 0 : 24)))
  const orbit = (n: number) => Math.max(100 + n * 10 + (rx - 45), ownerW / 2 + rx + 24)
  const cellW = useCase ? 220 + rx * 2 + ownerW - 55 : 2 * (orbit(count) + rx + 20)
  const cellH = useCase ? Math.max(180, count * 48 + 40) : 2 * (Math.ceil(orbit(count) * 0.55) + 40)
  const nodes: DNode[] = []
  const edges: DiagramConfig['edges'] = []
  const cells: { x: number; y: number; w: number; h: number }[] = []

  function ellipse(node: DNode, cx: number, cy: number, r: number) {
    nodes.push({ ...node, data: { ...node.data, rx: r, ry },
      position: { x: cx - r, y: cy - ry }, zIndex: 10 })
  }

  groups.forEach(({ owner, children, edges: links }, index) => {
    if (!owner) return
    const x = index % cols * cellW, y = Math.floor(index / cols) * cellH
    cells.push({ x, y, w: cellW, h: cellH })
    const cx = x + cellW / 2, cy = y + cellH / 2
    const n = children.length
    if (useCase) {
      nodes.push({ ...owner, position: { x: x + 40 + (ownerW - 55) / 2, y: cy - 40 } })
      const r = Math.max(55, ...children.map(radius))
      children.forEach((child, i) => ellipse(child, x + 125 + ownerW + rx, cy + (i - (n - 1) / 2) * 48, r))
    } else {
      const w = Math.max(90, labelWidth(owner) + 24)
      nodes.push({ ...owner, data: { ...owner.data, nodeW: w, nodeH: 36 },
        position: { x: cx - w / 2, y: cy - 18 }, zIndex: 20 })
      const a = orbit(n), b = Math.round(a * 0.55)
      children.forEach((child, i) => {
        const angle = -Math.PI / 2 + 2 * Math.PI * i / n
        ellipse(child, cx + a * Math.cos(angle), cy + b * Math.sin(angle), rx)
      })
    }
    const ids = new Set(children.map(child => child.id))
    edges.push(...links.filter(link => ids.has(link.target)))
  })
  const bottom = Math.ceil(groups.length / cols) * cellH
  for (const { node, cx, cy } of unlinkedEllipses(all, bottom, rx, ry)) {
    ellipse(node, cx, cy, rx)
    cells.push({ x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 })
  }
  return { nodes, edges, bounds: bounds(cells) }
}
