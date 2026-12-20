import { applyPositions, isPlaced, union } from './canvasGeometry'
import { structureBox } from './diagramGeometry'
import { orthogonalLinks } from './flowRouting'
import dagre from 'dagre'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData } from '../types/diagram'

// ===== dagre layout (保留) =====
const NODE_WIDTH = 120
const NODE_HEIGHT = 40

export function getLayoutedElements(
  nodes: Node<DiagramNodeData>[],
  edges: Edge[],
  direction: 'TB' | 'LR' = 'TB'
): { nodes: Node<DiagramNodeData>[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: direction, nodesep: 60, ranksep: 80 })

  nodes.forEach((node) => {
    const w = (node.measured?.width ?? node.width ?? NODE_WIDTH) as number
    const h = (node.measured?.height ?? node.height ?? NODE_HEIGHT) as number
    g.setNode(node.id, { width: w, height: h })
  })

  edges.forEach((edge) => g.setEdge(edge.source, edge.target))
  dagre.layout(g)

  const layoutedNodes = nodes.map((node) => {
    const pos = g.node(node.id)
    if (!pos) return node
    return {
      ...node,
      position: {
        x: pos.x - (pos.width as number) / 2,
        y: pos.y - (pos.height as number) / 2,
      },
    }
  })

  return { nodes: layoutedNodes, edges }
}

// ===== 树状层次结构布局 =====

interface TreeLayoutOptions {
  /** 根节点 Y */
  rootY: number
  /** 根节点宽/高 */
  rootW: number
  rootH: number
  /** Level-1 横向矩形宽/高 */
  lv2W: number
  lv2H: number
  /** Level-1 节点 Y */
  lv2Y: number
  /** 子树间最小间隙 */
  subtreeGap: number
  /** Level-2 竖排矩形宽/高 */
  lv3W: number
  lv3H: number
  /** Level-2 节点间隙 (相邻叶子矩形边缘间距) */
  lv3Gap: number
  /** Level-2 节点 Y */
  lv3Y: number
  /** 垂直级间距，用于 step edge offset 计算 */
  levelVSpacing: number
}

const defaultOptions: TreeLayoutOptions = {
  rootY: 20,
  rootW: 200,
  rootH: 30,
  lv2W: 80,
  lv2H: 30,
  lv2Y: 100,
  subtreeGap: 40,
  lv3W: 20,
  lv3H: 110,
  lv3Gap: 26,
  lv3Y: 175,
  levelVSpacing: 60,
}

export function layoutTreeStructure(
  nodes: Node<DiagramNodeData>[],
  edges: Edge[],
  opts: Partial<TreeLayoutOptions> = {}
): { nodes: Node<DiagramNodeData>[]; edges: Edge[] } {
  const o = { ...defaultOptions, ...opts }

  const nodeMap = new Map(nodes.map(n => [n.id, { ...n, data: { ...n.data } }]))
  const adjacency = new Map(nodes.map(n => [n.id, [] as string[]]))
  const incoming = new Set<string>()
  for (const { source, target } of edges) {
    if (!nodeMap.has(source) || !nodeMap.has(target)) continue
    adjacency.get(source)!.push(target)
    incoming.add(target)
  }

  // Build a spanning forest for placement only. Keep cross-links and cycles in the output.
  const rootIds = nodes.filter(n => !incoming.has(n.id)).map(n => n.id)
  const levels = new Map(rootIds.map(id => [id, 0]))
  const children = new Map<string, string[]>()
  const order = [...rootIds]
  let cursor = 0
  function visit() {
    while (cursor < order.length) {
      const id = order[cursor++]
      const kids: string[] = []
      children.set(id, kids)
      for (const child of adjacency.get(id)!) {
        if (levels.has(child)) continue
        levels.set(child, levels.get(id)! + 1)
        kids.push(child)
        order.push(child)
      }
    }
  }
  visit()
  for (const n of nodes) {
    if (levels.has(n.id)) continue
    rootIds.push(n.id)
    order.push(n.id)
    levels.set(n.id, 0)
    visit()
  }

  // 读取第一个根节点的设置参数
  const rootNd = nodeMap.get(rootIds[0])
  const userFontSize = (rootNd?.data?.fontSize as number) || 14
  const userFontFamily = (rootNd?.data?.fontFamily as string) || 'SimSun'
  const userSpacing = (rootNd?.data?.spacing as number) || 26
  o.lv3Gap = Math.max(0, userSpacing)
  const charPx = userFontSize + Math.max(1, userFontSize * 0.15)
  o.lv3W = Math.max(18, userFontSize * 1.2)
  o.lv2H = userFontSize + Math.round(userFontSize * 0.4) * 2 + 2
  o.rootH = o.lv2H
  const verticalLabels = order.filter(id => levels.get(id)! >= 2)
  const maxChars = verticalLabels.reduce((max, id) =>
    Math.max(max, [...String(nodeMap.get(id)!.data.label ?? '')].length), 0)
  o.lv3H = Math.max(50, maxChars * charPx + 8)
  const padH = Math.round(userFontSize * 1.1)
  const widths = new Map<string, number>()
  const subtreeWidths = new Map<string, number>()
  const childrenWidths = new Map<string, number>()
  const gap = (id: string) => levels.get(id) === 0 ? o.subtreeGap : o.lv3Gap

  // Bottom up: reserve the entire descendant span at every level.
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]
    const node = nodeMap.get(id)!
    const vertical = levels.get(id)! >= 2
    const labelWidth = [...String(node.data.label ?? '')].reduce((w, ch) => w + (ch.charCodeAt(0) > 127 ? 1 : 0.6) * userFontSize, 0)
    const w = vertical ? o.lv3W : Math.ceil(labelWidth) + padH * 2
    node.data = { ...node.data, fontSize: userFontSize, fontFamily: userFontFamily,
      vertical, nodeW: w, nodeH: vertical ? o.lv3H : o.lv2H }
    widths.set(id, w)
    const kids = children.get(id)!
    const span = kids.reduce((sum, child) => sum + subtreeWidths.get(child)!, 0)
      + Math.max(0, kids.length - 1) * gap(id)
    childrenWidths.set(id, span)
    subtreeWidths.set(id, Math.max(w, span))
  }

  // Top down: center a node and its group of children in that span.
  const centers = new Map<string, number>()
  function placeRow(ids: string[], left: number, space: number) {
    for (const id of ids) {
      const width = subtreeWidths.get(id)!
      centers.set(id, left + width / 2)
      left += width + space
    }
  }
  placeRow(rootIds, 0, o.subtreeGap)
  for (const id of order) {
    const cx = centers.get(id)!
    const level = levels.get(id)!
    const y = level === 0 ? o.rootY : level === 1 ? o.lv2Y : o.lv3Y + (level - 2) * (o.lv3H + o.levelVSpacing)
    nodeMap.get(id)!.position = { x: cx - widths.get(id)! / 2, y }
    placeRow(children.get(id)!, cx - childrenWidths.get(id)! / 2, gap(id))
  }
  const layoutedNodes = nodes.map(n => nodeMap.get(n.id)!)
  if (nodes.some(n => isPlaced(n.data.views?.main))) {
    const positions = applyPositions({ nodes }, layoutedNodes.map(n => ({ id: n.id, ...n.position, ...structureBox(n) })))
    positions.forEach(({x,y},i) => { layoutedNodes[i].position = { x,y } })
  }

  // 自定义 StructureEdge：步进折线，同一父节点所有子边水平段精确对齐
  const styledEdges = edges.map((e) => ({
    ...e,
    type: 'structure',
    style: { stroke: '#000', strokeWidth: 1 },
  }))

  return { nodes: layoutedNodes, edges: styledEdges }
}

/**
 * 流程图分层（活动图用）：从 start 出发 BFS 求每个节点的层号。
 *
 * 关键点：已经分过层的节点不再改动 —— 像「重新派单 → 上门维修」这种回边会让 BFS
 * 回到浅层节点，若允许覆盖就会在环上无限循环。回边保持原层由图形库自己绕行。
 *
 * drawio 导出与 SVG 导出共用这一份实现，避免两处排版算法各写一套、行为不一致。
 */
export function rankOfFlow(
  nodes: { id: string; type?: string }[],
  edges: { source: string; target: string }[],
): Map<string, number> {
  const adj = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  for (const e of edges) {
    const list = adj.get(e.source)
    if (list && adj.has(e.target)) list.push(e.target)
  }
  const rank = new Map<string, number>()
  const queue: string[] = nodes.filter((n) => n.type === 'start').map((n) => n.id)
  if (!queue.length && nodes.length) queue.push(nodes[0].id)
  queue.forEach((id) => rank.set(id, 0))
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]
    const next = (rank.get(cur) ?? 0) + 1
    for (const nx of adj.get(cur) || []) {
      if (rank.has(nx)) continue
      rank.set(nx, next)
      queue.push(nx)
    }
  }
  // 未与 start 连通的节点排在最后
  let maxRank = 0
  rank.forEach((r) => {
    if (r > maxRank) maxRank = r
  })
  nodes.forEach((n) => {
    if (!rank.has(n.id)) rank.set(n.id, maxRank + 1)
  })
  return rank
}

export interface LayeredItem {
  id: string
  w: number
  h: number
}

/**
 * 分层布局（类图用）：把"被依赖方"放上层、依赖方放下层。
 *
 * 类图里箭头指向被依赖的一方（子类 → 父类、实现类 → 接口、使用方 → 被使用方），
 * 所以层号取"沿出边走到汇点的最长路径"：汇点（没人可依赖的基础类/接口）在第 0 层，
 * 越往下越是具体的业务类 —— 这正是类图习惯的阅读顺序，继承箭头也自然朝上。
 *
 * 之后做一轮重心排序（层内按上一层邻居的平均位置排），最后每层横向居中。
 * 原来的 sqrt 网格会让关系线长距离斜穿整张图，标签也会被框压住。
 */
export function layeredLayoutOf(
  nodes: LayeredItem[],
  edges: { source: string; target: string }[],
  opts: {
    hGap?: number
    vGap?: number
    startX?: number
    startY?: number
    /**
     * 参与"定层"的边（缺省表示全部）。类图应只传继承/实现边：
     * 关联/依赖只影响层内排序 —— 否则一条 业主 → 维修评价 → 报修单 → 设施 的依赖链
     * 会把子类压到最底层，拉出几百像素的长斜线。
     */
    rankEdges?: { source: string; target: string }[]
  } = {},
): Map<string, { x: number; y: number }> {
  const hGap = opts.hGap ?? 60
  const vGap = opts.vGap ?? 90
  const startX = opts.startX ?? 100
  const startY = opts.startY ?? 60

  const rankEdges = (opts.rankEdges && opts.rankEdges.length ? opts.rankEdges : edges).filter(
    (e) => e.source !== e.target,
  )

  // 层内排序用的（全部）邻接
  const inn = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  for (const e of edges) {
    if (e.source === e.target) continue
    if (inn.has(e.source) && inn.has(e.target)) inn.get(e.target)!.push(e.source)
  }

  // 定层用的（只含 rankEdges）邻接
  const rankOut = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  const touched = new Set<string>()
  for (const e of rankEdges) {
    if (rankOut.has(e.source) && rankOut.has(e.target)) {
      rankOut.get(e.source)!.push(e.target)
      touched.add(e.source)
      touched.add(e.target)
    }
  }

  // 层号 = 沿 rankEdges 到汇点的最长路径（DFS + 记忆化；环上不死循环）
  const rank = new Map<string, number>()
  const visiting = new Set<string>()
  const rankOf = (id: string): number => {
    const cached = rank.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 0
    visiting.add(id)
    let r = 0
    for (const nx of rankOut.get(id) || []) r = Math.max(r, rankOf(nx) + 1)
    visiting.delete(id)
    rank.set(id, r)
    return r
  }
  nodes.forEach((n) => rankOf(n.id))

  // 不参与继承/实现的类（如报修单/设施）统一排到继承层次之下，
  // 而不是跟基础类一起挤在第 0 层
  const hierarchyNodes = nodes.filter((n) => touched.has(n.id))
  if (hierarchyNodes.length && hierarchyNodes.length < nodes.length) {
    const maxHier = Math.max(...hierarchyNodes.map((n) => rank.get(n.id) ?? 0))
    nodes.forEach((n) => {
      if (!touched.has(n.id)) rank.set(n.id, maxHier + 1)
    })
  }

  // 层内排序：按上一层邻居的平均 x 位置（重心）迭代两轮
  const byRank = new Map<number, LayeredItem[]>()
  nodes.forEach((n) => {
    const r = rank.get(n.id) ?? 0
    const list = byRank.get(r)
    if (list) list.push(n)
    else byRank.set(r, [n])
  })
  const ranks = [...byRank.keys()].sort((a, b) => a - b)
  const orderIndex = new Map<string, number>()
  for (const r of ranks) {
    const list = byRank.get(r)!
    list.forEach((n, i) => orderIndex.set(n.id, i))
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const r of ranks) {
      const list = byRank.get(r)!
      const bary = new Map<string, number>()
      list.forEach((n) => {
        const prev = inn.get(n.id) || []
        const vals = prev.map((p) => orderIndex.get(p)).filter((v): v is number => v !== undefined)
        bary.set(n.id, vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : orderIndex.get(n.id) ?? 0)
      })
      list.sort((a, b) => (bary.get(a.id) ?? 0) - (bary.get(b.id) ?? 0))
      list.forEach((n, i) => orderIndex.set(n.id, i))
    }
  }

  // 计算每层的行高与行宽，逐层横向居中
  const rowInfo = new Map<number, { y: number; items: LayeredItem[]; width: number }>()
  let cursorY = startY
  const maxRowWidth = Math.max(
    ...ranks.map((r) => byRank.get(r)!.reduce((acc, n) => acc + n.w, 0) + Math.max(0, byRank.get(r)!.length - 1) * hGap),
    1,
  )
  for (const r of ranks) {
    const list = byRank.get(r)!
    const rowH = Math.max(...list.map((n) => n.h))
    const rowW = list.reduce((acc, n) => acc + n.w, 0) + Math.max(0, list.length - 1) * hGap
    rowInfo.set(r, { y: cursorY, items: list, width: rowW })
    cursorY += rowH + vGap
  }

  const pos = new Map<string, { x: number; y: number }>()
  for (const r of ranks) {
    const info = rowInfo.get(r)!
    let x = startX + (maxRowWidth - info.width) / 2
    for (const n of info.items) {
      pos.set(n.id, { x: Math.round(x), y: Math.round(info.y) })
      x += n.w + hGap
    }
  }
  return pos
}

// Size deployment nodes before routing so intermediate nodes and technology
// captions are obstacles, even when the input order is unrelated to the topology.
export function deploymentLayout(nodes: Node<DiagramNodeData>[], edges: Edge[]) {
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  graph.setGraph({ rankdir: 'LR', ranksep: 72, nodesep: 54, marginx: 36, marginy: 36 })
  const widthOf = (text: string, size: number) =>
    [...text].reduce((w, ch) => w + size * (ch.charCodeAt(0) > 127 ? 1 : 0.62), 0)
  const ids = new Map(nodes.map((node, i) => [node.id, 'n' + i]))
  for (const node of nodes) {
    const width = Math.ceil(Math.max(150, widthOf(node.data.label, 12) + 32, widthOf(String(node.data.technology || ''), 10) + 28))
    graph.setNode(ids.get(node.id)!, { width, height: 90 })
  }
  const links = edges.flatMap((edge, i) => {
    const v = ids.get(edge.source), w = ids.get(edge.target)
    if (!v || !w) return []
    const label = String(edge.label || edge.data?.label || '')
    const key = { v, w, name: 'e' + i }
    graph.setEdge(key, { labelpos: 'c', width: label ? widthOf(label, 11) + 12 : 0, height: label ? 20 : 0 })
    return [{ edge, key, label }]
  })
  if (nodes.length) dagre.layout(graph)
  const placed = applyPositions({ nodes }, nodes.map(node => {
    const { x, y, width, height } = graph.node(ids.get(node.id)!)
    return { node, id: node.id, x: x - width / 2, y: y - height / 2, w: width, h: height }
  }))
  const manual = nodes.some(n => isPlaced(n.data.views?.main))
  const routed = manual ? orthogonalLinks(placed, edges) : undefined
  const b = manual ? union([...placed, ...links.flatMap(({edge,label}) => {
    const r = routed!.get(edge.id)!
    const w = widthOf(label,11)
    return [...r.points.map(p => ({...p,w:0,h:0})), {x:r.x-w/2,y:r.y-10,w,h:20}]
  })]) : null
  return {
    nodes: placed, x: b ? b.x-36 : 0, y: b ? b.y-36 : 0,
    links: links.map(({ edge, key, label }) => {
      const route = routed?.get(edge.id) ?? graph.edge(key)
      return { edge, label, points: route.points, x: Number(route.x), y: Number(route.y) }
    }),
    width: b ? b.w+72 : graph.graph().width || 400, height: b ? b.h+72 : graph.graph().height || 300,
  }
}
