import type { Node } from '@xyflow/react'
import type { DiagramConfig, DiagramNodeData } from '../types/diagram'

export const DEFAULT_FONT_FAMILY = 'SimSun'
export const DEFAULT_FONT_SIZE = 14

export interface TreeNode {
  id: string
  label: string
  vertical: boolean
  children: TreeNode[]
  fontSize?: number
  fontFamily?: string
  spacing?: number
}

export interface EntityState {
  fontFamily?: string
  fontSize?: number
  entities: {
    id: string
    label: string
    attributes: { id: string; label: string }[]
  }[]
  /**
   * 未被任何实体引用的椭圆节点（例如历史数据里被孤立、或手工删除实体后残留的属性）。
   * 由 App 从配置里挑出来注入，编辑器里可查看 / 删除；应用时原样写回为无连线节点，
   * 避免「看不见 → 编辑一次就被静默删除」。
   */
  unlinkedAttributes?: { id: string; label: string }[]
}

/**
 * 功能结构图：配置 → 编辑器状态（**森林**，不是单棵树）。
 *
 * 历史缺陷：旧实现只取「第一个无入边的节点」当根，
 * - 配置里有多个顶层模块时，其余模块及其子树在「应用修改」后被静默删除；
 * - 配置里有环（数据损坏 / 手工导入）时 `build()` 无 visited，直接 `Maximum call stack size exceeded` 把整个应用打白；
 * - 没有任何根（纯环）或空配置时伪造 `{id:'root',label:'系统'}`，应用后被写回成真实数据，覆盖用户内容。
 *
 * 现在：DFS 带 visited（防环 / 防 DAG 重复），未被任何根覆盖的节点再作为新根补上（不丢数据），
 * 无节点时返回空森林（编辑器显示空态 + 「添加根节点」，绝不伪造节点）。
 */
export function configToTreeState(cfg: DiagramConfig): { roots: TreeNode[] } {
  const nodeMap = new Map<string, Node<DiagramNodeData>>()
  for (const n of cfg.nodes) if (!nodeMap.has(n.id)) nodeMap.set(n.id, n)

  const childrenMap = new Map<string, string[]>()
  for (const e of cfg.edges) {
    const source = String(e.source)
    const target = String(e.target)
    if (!nodeMap.has(source) || !nodeMap.has(target)) continue
    const list = childrenMap.get(source) || []
    if (!list.includes(target)) list.push(target)
    childrenMap.set(source, list)
  }

  const styleSource = cfg.nodes[0]?.data
  const fontFamily = styleSource?.fontFamily || DEFAULT_FONT_FAMILY
  const fontSize = styleSource?.fontSize || DEFAULT_FONT_SIZE
  const spacing = (styleSource?.spacing as number) || 26

  const hasParent = new Set(cfg.edges.map((e) => String(e.target)))
  const visited = new Set<string>()

  function build(id: string, depth: number): TreeNode {
    visited.add(id)
    const node = nodeMap.get(id)
    const children = (childrenMap.get(id) || [])
      .filter((cid) => nodeMap.has(cid))
      .map((cid) => visited.has(cid)
        // 已访问过的子节点（共享子节点 / 环的回边）：浅拷贝成叶子 ——
        // 既保留这条边（否则「应用修改」会把 p2→shared 静默删掉），又不会无限递归。
        // 编辑器用「父级维度编辑态键」区分两处副本，treeToJson 会按 id 去重节点但保留每条边。
        ? {
            id: cid,
            label: nodeMap.get(cid)?.data.label ?? cid,
            vertical: nodeMap.get(cid)?.data.vertical ?? depth + 1 >= 2,
            children: [] as TreeNode[],
          }
        : build(cid, depth + 1))
    return {
      id,
      label: node?.data.label ?? id,
      vertical: node?.data.vertical ?? depth >= 2,
      fontSize: depth === 0 ? ((node?.data.fontSize as number) || fontSize) : undefined,
      fontFamily: depth === 0 ? ((node?.data.fontFamily as string) || fontFamily) : undefined,
      spacing: depth === 0 ? ((node?.data.spacing as number) || spacing) : undefined,
      children,
    }
  }

  const roots: TreeNode[] = []
  // 第一轮：真正的顶层节点（无入边），保持配置顺序
  for (const n of cfg.nodes) {
    if (hasParent.has(n.id) || visited.has(n.id)) continue
    roots.push(build(n.id, 0))
  }
  // 第二轮：只出现在环里 / 不可达的节点 —— 让它们各自成根，既不丢数据也不会无限递归
  for (const n of cfg.nodes) {
    if (visited.has(n.id)) continue
    roots.push(build(n.id, 0))
  }
  return { roots }
}

/**
 * 森林 → JSON：遍历全部根，输出所有节点与边。
 * 与原单根实现保持一致：只有根节点带 fontSize / fontFamily / spacing。
 */
export function treeToJson(roots: TreeNode[], fontSize = DEFAULT_FONT_SIZE, spacing = 26, fontFamily = DEFAULT_FONT_FAMILY): string {
  const nodes: Record<string, unknown>[] = []
  const edges: Record<string, unknown>[] = []
  const seenNodes = new Set<string>()
  const seenEdges = new Set<string>()
  function walk(node: TreeNode, isRoot = false) {
    if (!seenNodes.has(node.id)) {
      seenNodes.add(node.id)
      const n: Record<string, unknown> = { id: node.id, type: 'rectangle', label: node.label, vertical: node.vertical }
      if (isRoot) { n.fontSize = node.fontSize || fontSize; n.fontFamily = node.fontFamily || fontFamily; n.spacing = node.spacing || spacing }
      nodes.push(n)
    }
    node.children.forEach((child) => {
      const eid = `e_${node.id}_${child.id}`
      if (!seenEdges.has(eid)) {
        seenEdges.add(eid)
        edges.push({ id: eid, source: node.id, target: child.id })
      }
      walk(child)
    })
  }
  roots.forEach((root) => walk(root, true))
  return JSON.stringify({ nodes, edges }, null, 2)
}

export function configToEntityState(cfg: DiagramConfig): EntityState {
  const firstById = new Map<string, Node<DiagramNodeData>>()
  for (const n of cfg.nodes) if (!firstById.has(n.id)) firstById.set(n.id, n)

  const entities: Node<DiagramNodeData>[] = []
  const seenEntity = new Set<string>()
  for (const n of cfg.nodes) {
    if (n.type !== 'rectangle' || seenEntity.has(n.id)) continue
    seenEntity.add(n.id)
    entities.push(n)
  }

  const styleSource = cfg.nodes[0]?.data
  const usedAttributeIds = new Set<string>()
  const stateEntities = entities.map((ent) => {
    const seen = new Set<string>()
    const attributes: { id: string; label: string }[] = []
    // 按该实体的出边顺序收集属性（列表顺序 = 图上顺序），同 id 只保留一条
    for (const e of cfg.edges) {
      if (String(e.source) !== ent.id) continue
      const target = String(e.target)
      if (seen.has(target)) continue
      const node = firstById.get(target)
      if (!node || node.type !== 'ellipse') continue
      seen.add(target)
      usedAttributeIds.add(target)
      attributes.push({ id: node.id, label: (node.data.label as string) || '' })
    }
    return {
      id: ent.id,
      label: ent.data.label,
      attributes,
    }
  })

  // 未被任何实体引用的椭圆：保留并在编辑器「未关联属性」区块里可管理，不再静默删除
  const unlinkedAttributes: { id: string; label: string }[] = []
  const seenUnlinked = new Set<string>()
  for (const n of cfg.nodes) {
    if (n.type !== 'ellipse' || usedAttributeIds.has(n.id) || seenUnlinked.has(n.id)) continue
    seenUnlinked.add(n.id)
    unlinkedAttributes.push({ id: n.id, label: (n.data.label as string) || '' })
  }

  return {
    fontFamily: styleSource?.fontFamily || DEFAULT_FONT_FAMILY,
    fontSize: styleSource?.fontSize || DEFAULT_FONT_SIZE,
    entities: stateEntities,
    unlinkedAttributes,
  }
}

export function entityToJson(state: EntityState): string {
  const nodes: Record<string, unknown>[] = []
  const edges: Record<string, unknown>[] = []
  const fontFamily = state.fontFamily || DEFAULT_FONT_FAMILY
  const fontSize = state.fontSize || DEFAULT_FONT_SIZE
  const emitted = new Set<string>()
  state.entities.forEach((ent) => {
    if (!emitted.has(ent.id)) {
      emitted.add(ent.id)
      nodes.push({ id: ent.id, type: 'rectangle', label: ent.label, fontFamily, fontSize })
    }
    const seenAttr = new Set<string>()
    ent.attributes.forEach((a, i) => {
      // 同一个属性 id 被多个实体引用（共享属性）时节点只输出一次，
      // 否则每应用一次就多一份节点，连续应用会指数膨胀；
      // 但每条 (实体 → 属性) 的连线仍要保留，否则共享属性会只剩一条边。
      if (!seenAttr.has(a.id)) {
        seenAttr.add(a.id)
        if (!emitted.has(a.id)) {
          emitted.add(a.id)
          nodes.push({ id: a.id, type: 'ellipse', label: a.label, rx: 45, ry: 18, fontFamily, fontSize })
        }
      }
      edges.push({ id: `e_${ent.id}_${i}`, source: ent.id, target: a.id })
    })
  })
  // 未被任何实体引用的椭圆：原样输出为无连线节点（可见即可删）
  ;(state.unlinkedAttributes || []).forEach((a) => {
    if (emitted.has(a.id)) return
    emitted.add(a.id)
    nodes.push({ id: a.id, type: 'ellipse', label: a.label, rx: 45, ry: 18, fontFamily, fontSize })
  })
  return JSON.stringify({ nodes, edges }, null, 2)
}
