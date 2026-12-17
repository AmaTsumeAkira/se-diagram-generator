import type { Edge, Node } from '@xyflow/react'
import type { DiagramNodeData } from '../types/diagram'

/**
 * 历史格式把 dia_ 前缀去掉作为关系 ID。导入的菱形可用任意 ID（如 owns），
 * 也可与 dia_owns 并存。所有阶段按同一顺序分配关系 ID，保留原节点和端点。
 */
export function indexErDiamonds<T extends { id: string }>(diamonds: T[]): Map<string, T> {
  const index = new Map<string, T>()
  for (const node of diamonds) {
    const base = node.id.replace(/^(dia_)+/, '') || node.id
    let key = base, suffix = 2
    while (index.has(key)) key = `${base}_${suffix++}`
    index.set(key, node)
  }
  return index
}

export function diamondsByEdge<T extends { id: string; type?: string }>(nodes: T[]): Map<string, T> {
  const byRelation = indexErDiamonds(nodes.filter((n) => n.type === 'erDiamond'))
  return new Map([...byRelation].map(([id, node]) => [`e_${id}`, node]))
}

/**
 * ER 图关系补全（编辑器 / HTTP API 共用一份实现）
 *
 * 背景：ER 图的排版与寻线引擎（src/utils/erRouting.ts 的 collectERRelations）只从
 * erDiamond 节点推导关系；直接在实体之间连边（entity ↔ entity）会被完全忽略 ——
 * SVG 里只剩实体框，没有联系线和基数标注。
 *
 * 编辑器自己的 ER 配置一直是「实体 → 菱形 → 实体」三段式，但外部导入或 API 传进来的数据往往是最直白的 entity ↔ entity 直连边。这里把直连边就地改写成
 * 三段式（保留 label 作为联系名、sourceCard/targetCard 作为两端基数），
 * 让外部输入与编辑器内部格式一致。
 *
 * 幂等：没有直连边时原样返回；已存在菱形的关系不动。
 */
export function normalizeErRelations<T extends { nodes: Node<DiagramNodeData>[]; edges: Edge[] }>(cfg: T): T {
  const nodes = Array.isArray(cfg?.nodes) ? cfg.nodes : []
  const edges = Array.isArray(cfg?.edges) ? cfg.edges : []
  const entityIds = new Set(nodes.filter((n) => n.type === 'erEntity').map((n) => n.id))
  if (entityIds.size === 0) return cfg

  const byEdge = diamondsByEdge(nodes)
  const direct = edges.filter((e) => entityIds.has(String(e.source)) && entityIds.has(String(e.target)) &&
    !(Array.isArray(e.data?.line) && byEdge.has(e.id)))
  if (direct.length === 0) return cfg

  const keptEdges = edges.filter((e) => !direct.includes(e))
  const addedNodes: Node<DiagramNodeData>[] = []
  const addedEdges: Edge[] = []

  const used = new Set([...nodes.map(node => node.id), ...edges.map(edge => edge.id)])
  direct.forEach((edge, index) => {
    const relId = String(edge.id || `rel_${index + 1}`).replace(/[^a-zA-Z0-9_]/g, '_')
    const base = relId.replace(/^(dia_)+/, '') || 'relation'
    let diamondId = `dia_${base}`
    let suffix = 1
    while (used.has(diamondId) || byEdge.has(`e_${diamondId.slice(4)}`) || used.has(`e_${diamondId}_in`) || used.has(`e_${diamondId}_out`)) {
      diamondId = `dia_${base}_${suffix++}`
    }
    used.add(diamondId)
    used.add(`e_${diamondId}_in`)
    used.add(`e_${diamondId}_out`)
    const data = (edge.data ?? {}) as Record<string, unknown>
    const srcCard = (data.sourceCard as string) || '1'
    const tgtCard = (data.targetCard as string) || 'N'
    const label = [edge.label, data.label].find((v): v is string => typeof v === 'string' && !!v.trim()) || '关联'
    addedNodes.push({
      id: diamondId,
      type: 'erDiamond',
      data: { label },
      position: { x: 0, y: 0 },
    })
    addedEdges.push(
      { id: `e_${diamondId}_in`, source: String(edge.source), target: diamondId, data: { sourceCard: srcCard, sourceRole: data.sourceRole } },
      { id: `e_${diamondId}_out`, source: diamondId, target: String(edge.target), data: { targetCard: tgtCard, targetRole: data.targetRole } },
    )
  })

  return {
    ...cfg,
    nodes: [...nodes, ...addedNodes],
    edges: [...keptEdges, ...addedEdges],
  }
}
