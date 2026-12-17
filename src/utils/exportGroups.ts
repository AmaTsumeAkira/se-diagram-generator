import type { DiagramConfig, DiagramType } from '../types/diagram'

type DNode = DiagramConfig['nodes'][number]
interface ExportGroup extends DiagramConfig {
  owner?: DNode
  children: DNode[]
}

/** 用例、属性按所属角色或实体分组。未关联项独立成组，不虚构父节点或连线。 */
export function buildExportGroups(type: DiagramType, nodes: DNode[], edges: DiagramConfig['edges']): ExportGroup[] {
  if (type !== 'usecase' && type !== 'entity') return []
  const ownerType = type === 'usecase' ? 'actor' : 'rectangle'
  const childType = type === 'usecase' ? 'usecase' : 'ellipse'
  const owners = nodes.filter(n => n.type === ownerType)
  const children = nodes.filter(n => n.type === childType)
  const linked = new Set<string>()
  const groups: ExportGroup[] = owners.map(owner => {
    const links = edges.filter(e => e.source === owner.id)
    const ids = new Set(links.map(e => e.target))
    const members = children.filter(n => ids.has(n.id))
    members.forEach(n => linked.add(n.id))
    return { owner, children: members, nodes: [owner, ...members], edges: links }
  })
  const loose = children.filter(n => !linked.has(n.id))
  if (loose.length) groups.push({ children: loose, nodes: loose, edges: [] })
  return groups
}

/** 主图下方单独排布未关联的椭圆，可在没有任何角色或实体时独立绘制。 */
export function unlinkedEllipses(groups: ExportGroup[], top: number, rx: number, ry: number) {
  const items = groups.find(g => !g.owner)?.children ?? []
  const cols = Math.ceil(Math.sqrt(items.length))
  return items.map((node, index) => ({
    node, rx, ry,
    cx: (index % cols + 0.5) * (rx * 2 + 32),
    cy: top + (Math.floor(index / cols) + 0.5) * (ry * 2 + 24),
  }))
}
