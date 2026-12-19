import type { Edge, Node } from '@xyflow/react'
import type { DiagramConfig, DiagramNodeData } from '../types/diagram'
import { uid } from './uid'

export const DEFAULT_FONT_FAMILY = 'SimSun'
export const DEFAULT_FONT_SIZE = 14

interface Item {
  id: string
  label: string
  data?: Record<string, unknown>
}

/** Keep non-editable metadata without duplicating the label in the draft. */
function item({ id, data }: Node<DiagramNodeData>): Item {
  const { label, ...rest } = data
  return { id, label, data: rest }
}

export interface TreeNode extends Item {
  vertical: boolean
  children: TreeNode[]
  incoming?: Edge[]
  fontSize?: number
  fontFamily?: string
  spacing?: number
}

export interface EntityState {
  fontFamily?: string
  fontSize?: number
  entities: (Item & { attributes: (Item & { edge?: Edge })[] })[]
  extraEdges?: Edge[]
  /**
   * 未被任何实体引用的椭圆节点（例如历史数据里被孤立、或手工删除实体后残留的属性）。
   * 由 App 从配置里挑出来注入，编辑器里可查看 / 删除；应用时原样写回为无连线节点，
   * 避免「看不见 → 编辑一次就被静默删除」。
   */
  unlinkedAttributes?: Item[]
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

  const childrenMap = new Map<string, Map<string, Edge[]>>()
  for (const e of cfg.edges) {
    const source = String(e.source)
    const target = String(e.target)
    if (!nodeMap.has(source) || !nodeMap.has(target)) continue
    const children = childrenMap.get(source) ?? new Map<string, Edge[]>()
    const incoming = children.get(target) ?? []
    incoming.push(e)
    children.set(target, incoming)
    childrenMap.set(source, children)
  }

  const styleSource = cfg.nodes[0]?.data
  const fontFamily = styleSource?.fontFamily || DEFAULT_FONT_FAMILY
  const fontSize = styleSource?.fontSize || DEFAULT_FONT_SIZE
  const spacing = (styleSource?.spacing as number) || 26

  const hasParent = new Set(cfg.edges.map((e) => String(e.target)))
  const visited = new Set<string>()

  function build(id: string, depth: number): TreeNode {
    visited.add(id)
    const node = nodeMap.get(id)!
    const children = Array.from(childrenMap.get(id) ?? [], ([cid, incoming]) => {
      // A shared child or cycle appears again as a leaf. Its original edges still belong here.
      const target = nodeMap.get(cid)!
      const child = visited.has(cid)
        ? { ...item(target), vertical: target.data.vertical ?? depth + 1 >= 2, children: [] }
        : build(cid, depth + 1)
      return { ...child, incoming }
    })
    return {
      ...item(node),
      vertical: node.data.vertical ?? depth >= 2,
      fontSize: depth === 0 ? node.data.fontSize || fontSize : undefined,
      fontFamily: depth === 0 ? node.data.fontFamily || fontFamily : undefined,
      spacing: depth === 0 ? node.data.spacing || spacing : undefined,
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

/** A shared subtree is expanded only at its first occurrence. If that branch is
 * deleted, expand it at the next surviving reference, without following cycles. */
export function removeTreeNode(roots: TreeNode[], id: string): TreeNode[] {
  const children = new Map<string, Map<string, TreeNode>>()
  function collect(node: TreeNode) {
    const list = children.get(node.id) ?? new Map<string, TreeNode>()
    children.set(node.id, list)
    for (const child of node.children) {
      if (child.id !== id) list.set(child.id, child)
      collect(child)
    }
  }
  roots.forEach(collect)
  const visited = new Set<string>()
  function expand(node: TreeNode): TreeNode {
    if (visited.has(node.id)) return { ...node, children: [] }
    visited.add(node.id)
    return { ...node, children: Array.from(children.get(node.id)!.values(), expand) }
  }
  return roots.filter(root => root.id !== id).map(expand)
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
      const n: Record<string, unknown> = { ...node.data, id: node.id, type: 'rectangle', label: node.label, vertical: node.vertical }
      if (isRoot) { n.fontSize = node.fontSize || fontSize; n.fontFamily = node.fontFamily || fontFamily; n.spacing = node.spacing || spacing }
      nodes.push(n)
    }
    node.children.forEach((child) => {
      const pair = JSON.stringify([node.id, child.id])
      if (!seenEdges.has(pair)) {
        seenEdges.add(pair)
        if (child.incoming?.length) edges.push(...child.incoming)
        else edges.push({ id: uid(), source: node.id, target: child.id })
      }
      walk(child)
    })
  }
  roots.forEach((root) => walk(root, true))
  return JSON.stringify({ nodes, edges }, null, 2)
}

export function configToEntityState(cfg: DiagramConfig): EntityState {
  const entities: EntityState['entities'] = []
  const attributes = new Map<string, Item>()
  const seen = new Set<string>()
  for (const node of cfg.nodes) {
    if (seen.has(node.id)) continue
    seen.add(node.id)
    if (node.type === 'rectangle') entities.push({ ...item(node), attributes: [] })
    if (node.type === 'ellipse') attributes.set(node.id, item(node))
  }
  const byEntity = new Map(entities.map(ent => [ent.id, ent]))
  const extraEdges: Edge[] = []
  const linked = new Set<string>()
  const usedBy = new Map<string, Set<string>>()
  for (const edge of cfg.edges) {
    const owner = byEntity.get(edge.source)
    const attr = attributes.get(edge.target)
    if (!owner || !attr) {
      extraEdges.push(edge)
      continue
    }
    const attached = usedBy.get(owner.id) ?? new Set<string>()
    if (attached.has(attr.id)) continue
    attached.add(attr.id)
    usedBy.set(owner.id, attached)
    owner.attributes.push({ ...attr, edge })
    linked.add(attr.id)
  }
  const style = cfg.nodes[0]?.data
  return {
    fontFamily: style?.fontFamily || DEFAULT_FONT_FAMILY,
    fontSize: style?.fontSize || DEFAULT_FONT_SIZE,
    entities,
    unlinkedAttributes: [...attributes.values()].filter(attr => !linked.has(attr.id)),
    extraEdges,
  }
}

export function entityToJson(state: EntityState): string {
  const nodes: Record<string, unknown>[] = []
  const edges: Edge[] = []
  const fontFamily = state.fontFamily || DEFAULT_FONT_FAMILY
  const fontSize = state.fontSize || DEFAULT_FONT_SIZE
  const emitted = new Set<string>()
  function attribute(a: Item) {
    if (emitted.has(a.id)) return
    emitted.add(a.id)
    nodes.push({ rx: 45, ry: 18, ...a.data, id: a.id, type: 'ellipse', label: a.label, fontFamily, fontSize })
  }
  for (const ent of state.entities) {
    if (emitted.has(ent.id)) continue
    emitted.add(ent.id)
    nodes.push({ ...ent.data, id: ent.id, type: 'rectangle', label: ent.label, fontFamily, fontSize })
    for (const attr of ent.attributes) {
      attribute(attr)
      edges.push(attr.edge ?? { id: uid(), source: ent.id, target: attr.id })
    }
  }
  for (const a of state.unlinkedAttributes ?? []) attribute(a)
  for (const edge of state.extraEdges ?? []) {
    if (emitted.has(edge.source) && emitted.has(edge.target)) edges.push(edge)
  }
  return JSON.stringify({ nodes, edges }, null, 2)
}
