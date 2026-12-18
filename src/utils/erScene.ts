import { compactChenLayout, diamondHalfWidth, orthogonalLines } from './erCompactLayout'
import { gridCandidates } from './erGridLayout'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData, DiagramConfig, ERField, ERNotation } from '../types/diagram'
import { safeLabel, fontFamily, textWidth, bounds, erGroupBox } from './diagramGeometry'
import { indexErDiamonds } from './erRelationNormalize'
import { routeFieldLinks } from './erFieldRouting'
import { hasOrthogonalAnchors, isOrtho, diamondOnPath, collectERRelations, routeRelations, scoreLayout, anchorOutside, type ERRelationInput, type ERBoxInput } from './erRouting'
import { erTextWidth, estimateEntityWidth, ringOrderedCells, ER_ENTITY_FONT } from './erLayout'
import { rectangle, path, centeredShape, textBox, scene, type Primitive } from './erPrimitives'

type DNode = Node<DiagramNodeData>

const sourceLabel = (rel: ERRelationInput) => [rel.srcCard, rel.sourceRole].filter(Boolean).join(' ')
const targetLabel = (rel: ERRelationInput) => [rel.tgtCard, rel.targetRole].filter(Boolean).join(' ')

/** ER 实体定位结果 */
export interface ErPlaced {
  x: number
  y: number
  w: number
  h: number
  cx: number
  cy: number
}

function erHubGrid(entities: DNode[], edges: Edge[], rows: number, cols: number) {
  // 实体邻接表：把菱形当"中继"折叠掉，只留表—表；同时兼容直接 entity↔entity 的边
  const adj = new Map<string, Set<string>>(entities.map((e) => [e.id, new Set<string>()]))
  const diaMembers = new Map<string, string[]>()
  for (const e of edges) {
    const s = String(e.source)
    const t = String(e.target)
    if (adj.has(s) && adj.has(t)) {
      adj.get(s)!.add(t)
      adj.get(t)!.add(s)
      continue
    }
    const dia = adj.has(s) ? t : adj.has(t) ? s : null
    const ent = adj.has(s) ? s : adj.has(t) ? t : null
    if (!dia || !ent) continue
    const list = diaMembers.get(dia)
    if (list) list.push(ent)
    else diaMembers.set(dia, [ent])
  }
  diaMembers.forEach((members) => {
    for (let i = 0; i < members.length; i++)
      for (let j = i + 1; j < members.length; j++) {
        adj.get(members[i])!.add(members[j])
        adj.get(members[j])!.add(members[i])
      }
  })

  const degree = (id: string) => adj.get(id)?.size ?? 0
  // 枢纽 = 连接最多的表；BFS 展开得到落位顺序，同层内按度数降序（强连接的更靠近中心）
  const order: string[] = []
  const seen = new Set<string>()
  if (entities.length) {
    let hub = entities[0]
    for (const e of entities) if (degree(e.id) > degree(hub.id)) hub = e
    let frontier = [hub.id]
    seen.add(hub.id)
    order.push(hub.id)
    while (frontier.length) {
      const cand = new Set<string>()
      for (const f of frontier) for (const nx of adj.get(f) || []) if (!seen.has(nx)) cand.add(nx)
      const uniq = [...cand].sort((a, b) => degree(b) - degree(a) || a.localeCompare(b))
      const next: string[] = []
      for (const c of uniq) {
        if (seen.has(c)) continue
        seen.add(c)
        next.push(c)
        order.push(c)
      }
      frontier = next
    }
    // 不连通的孤岛：接在队尾（各自成为新的 BFS 起点）
    for (const e of entities) if (!seen.has(e.id)) { seen.add(e.id); order.push(e.id) }
  }

  const ringAssign = new Map<string, { r: number; c: number }>()
  ringOrderedCells(rows, cols).forEach((cell, i) => {
    const id = order[i]
    if (id) ringAssign.set(id, cell)
  })
  return ringAssign
}

// 自动布局的直连图和字段图共用表格型的枢纽位置，手动坐标保持原样。
function autoErGrid(entities: DNode[], edges: Edge[]) {
  if (entities.length < 3 || entities.some(e => e.data.x != null || e.data.row != null)) return entities
  const cols = Math.ceil(Math.sqrt(entities.length))
  const cells = erHubGrid(entities, edges, Math.ceil(entities.length / cols), cols)
  return entities.map(e => {
    const cell = cells.get(e.id)!
    return { ...e, data: { ...e.data, row: cell.r, col: cell.c } }
  })
}

/**
 * ER 实体定位（四种表示法共用）。
 * 优先级：绝对坐标 (data.x/data.y) > 行列表格 (data.row/col) > 空位搜索。
 * 说明：编辑器里新增的实体没有坐标。若图上已有绝对坐标的实体，仍按 i%autoCols
 * 铺网格会与已有实体贴住（净空不足），或按全局序号被甩到画布下方很远的位置；
 * 因此改为在网格里找第一个与已有实体保持净空的空位。
 */
function placeErEntities(
  entities: DNode[],
  entWOf: (ent: DNode) => number,
  heightOf: (ent: DNode) => number = () => 44,
): Map<string, ErPlaced> {
  const cellH = 240
  const startX = 120
  const startY = 90
  const maxEntW = entities.length ? Math.max(...entities.map(entWOf)) : 180
  const cellW = maxEntW + 150
  const hasAbsEntity = entities.some((ent) => typeof ent.data.x === 'number' && typeof ent.data.y === 'number')
  const hasGridEntity = entities.some((ent) => ent.data.row !== undefined && ent.data.col !== undefined)
  const useGrid = hasGridEntity && !hasAbsEntity
  const usedCells = new Set(entities.filter(e => e.data.row != null && e.data.col != null)
    .map(e => `${e.data.row}:${e.data.col}`))
  const autoCols = entities.length ? Math.max(2, Math.ceil(Math.sqrt(entities.length))) : 2

  /** 已被占用的矩形（预先收集绝对坐标的，避免与后加入的实体抢位） */
  const occupied: { x: number; y: number; w: number; h: number }[] = entities
    .filter((ent) => typeof ent.data.x === 'number' && typeof ent.data.y === 'number')
    .map((ent) => ({ x: ent.data.x as number, y: ent.data.y as number, w: entWOf(ent), h: heightOf(ent) }))

  const GAP_SLOT = 30
  const hitsOccupied = (a: { x: number; y: number; w: number; h: number }) =>
    occupied.some(
      (o) =>
        !(
          a.x + a.w + GAP_SLOT <= o.x ||
          o.x + o.w + GAP_SLOT <= a.x ||
          a.y + a.h + GAP_SLOT <= o.y ||
          o.y + o.h + GAP_SLOT <= a.y
        ),
    )

  const freeSlot = (w: number, h: number): { x: number; y: number } => {
    for (let r = 0; r < 30; r++) {
      for (let c = 0; c < autoCols; c++) {
        const slot = { x: startX + c * cellW, y: startY + r * cellH, w, h }
        if (!hitsOccupied(slot)) {
          occupied.push(slot)
          return { x: slot.x, y: slot.y }
        }
      }
    }
    const fallback = { x: startX, y: startY + 30 * cellH, w, h }
    occupied.push(fallback)
    return { x: fallback.x, y: fallback.y }
  }

  const pos = new Map<string, ErPlaced>()
  entities.forEach((ent, i) => {
    const w = entWOf(ent)
    const h = heightOf(ent)
    let x: number
    let y: number
    if (typeof ent.data.x === 'number' && typeof ent.data.y === 'number') {
      x = ent.data.x
      y = ent.data.y
    } else if (useGrid && ent.data.row !== undefined && ent.data.col !== undefined) {
      const col = Number(ent.data.col)
      const row = Number(ent.data.row)
      x = startX + (isNaN(col) ? 0 : col) * cellW + (maxEntW - w) / 2
      y = startY + (isNaN(row) ? 0 : row) * cellH
    } else if (useGrid) {
      let slot = i
      while (usedCells.has(`${Math.floor(slot / autoCols)}:${slot % autoCols}`)) slot++
      usedCells.add(`${Math.floor(slot / autoCols)}:${slot % autoCols}`)
      x = startX + (slot % autoCols) * cellW + (maxEntW - w) / 2
      y = startY + Math.floor(slot / autoCols) * cellH
    } else {
      const slot = freeSlot(w, h)
      x = slot.x
      y = slot.y
    }
    pos.set(ent.id, { x, y, w, h, cx: x + w / 2, cy: y + h / 2 })
  })
  return pos
}

function resolveChenRoutes(nodes: DNode[], edges: Edge[]) {
  const entities = nodes.filter(n => n.type === 'erEntity')
  const diamonds = nodes.filter(n => n.type === 'erDiamond')

  // 框宽与布局端共用同一套估算（字号 14），避免"算出来的宽度"和"画出来的宽度"不一致
  const entWOf = (ent: DNode) =>
    estimateEntityWidth(String(ent.data.label || ''), (ent.data.fontSize as number) || ER_ENTITY_FONT)

  // ====== 1. 实体位置（四种表示法共用）======
  const entityPos = placeErEntities(entities, entWOf)

  // ====== 2. 解析联系 + 智能正交寻线（干线共用 / 避障 / 落点自动） ======
  const { relations, manual } = collectERRelations(
    diamonds.map((d) => ({ id: d.id, label: String(d.data.label || '') })),
    edges.map((e) => ({ id: e.id, source: e.source, target: e.target, data: e.data as Record<string, unknown> | undefined })),
  )

  const validLines = new Map<string, number[][]>()
  for (const relation of relations) {
    const line = manual.get(relation.id)
    const source = entityPos.get(relation.srcId), target = entityPos.get(relation.tgtId)
    if (!line || !source || !target) continue
    if (hasOrthogonalAnchors(line,
      { ...source, id: relation.srcId }, { ...target, id: relation.tgtId })) {
      validLines.set(relation.id, line)
    }
  }
  const routedList = routeRelations(
    entities.map(ent => ({ id: ent.id, ...entityPos.get(ent.id)! })),
    relations.filter(r => !validLines.has(r.id)),
    { spreadAnchors: false, separateOverlaps: true, avoidDiamonds: true },
  )
  const routedById = new Map(routedList.map((r) => [r.id, r]))
  const diaById = indexErDiamonds(diamonds)
  return { entities, entityPos, relations, validLines, routedById, diaById }
}

/** Keep a laid-out JSON export in sync with the renderer when importing old oblique routes. */
export function repairChenRoutes(config: DiagramConfig): DiagramConfig {
  if (!config.edges.some(e => Array.isArray(e.data?.line) && !isOrtho(e.data.line))) return config
  const { routedById, diaById } = resolveChenRoutes(config.nodes, config.edges)
  const positions = new Map<string, { x: number; y: number }>()
  const edges = config.edges.map(edge => {
    if (!Array.isArray(edge.data?.line) || !edge.id.startsWith('e_')) return edge
    const id = edge.id.slice(2)
    const route = routedById.get(id), diamond = diaById.get(id)
    if (!route || !diamond) return edge
    positions.set(diamond.id, route.diamond)
    return { ...edge, data: { ...edge.data, line: route.points,
      sourceCardAt: route.srcCardAt ?? undefined, targetCardAt: route.tgtCardAt ?? undefined } }
  })
  const nodes = config.nodes.map(node => {
    const point = positions.get(node.id)
    return point ? { ...node, data: { ...node.data, ...point } } : node
  })
  return { nodes, edges }
}

/** 陈氏表示法（实体 + 菱形联系 + 基数） */
function layoutChen(nodes: DNode[], edges: Edge[]) {
  const entH = 44
  const diaR = 16
  const { entities, entityPos, relations, validLines, routedById, diaById } = resolveChenRoutes(nodes, edges)

  // 手动折线（data.line）时的基数落点：先走出实体盒，再沿路径错开
  const placedCards: { x: number; y: number }[] = []
  const manualCardAt = (pts: number[][], atEnd: boolean, entId?: string) => {
    const pos = entId ? entityPos.get(entId) : undefined
    let x: number, y: number, horizontal: boolean
    if (pos) {
      const a = anchorOutside(pts, !atEnd, { x: pos.x, y: pos.y, r: pos.x + pos.w, b: pos.y + entH })
      x = a.x
      y = a.y
      horizontal = a.horizontal
    } else {
      const i0 = atEnd ? pts.length - 1 : 0
      const i1 = atEnd ? pts.length - 2 : 1
      const p0 = pts[i0]
      const p1 = pts[i1]
      const ddx = p1[0] - p0[0]
      const ddy = p1[1] - p0[1]
      const len = Math.hypot(ddx, ddy) || 1
      const dist = Math.min(30, len * 0.45)
      x = p0[0] + (ddx / len) * dist
      y = p0[1] + (ddy / len) * dist
      horizontal = Math.abs(ddx) >= Math.abs(ddy)
    }
    let px = horizontal ? x : x - 12
    let py = horizontal ? y - 9 : y
    let k = 0
    while (placedCards.some((c) => Math.hypot(c.x - px, c.y - py) < 16) && k < 12) {
      k++
      if (horizontal) py -= 15 * k
      else px -= 15 * k
    }
    placedCards.push({ x: px, y: py })
    return { x: px, y: py }
  }

  // ====== 3. 汇总绘制数据 ======
  interface RenderRel {
    dia: DNode
    points: number[][]
    diamond: { x: number; y: number }
    srcCard: string
    tgtCard: string
    srcCardAt: { x: number; y: number } | null
    tgtCardAt: { x: number; y: number } | null
  }
  const renderRels: RenderRel[] = []
  for (const rel of relations) {
    const dia = diaById.get(rel.id)
    if (!dia) continue
    const absX = dia.data.x as number | undefined
    const absY = dia.data.y as number | undefined
    const hasAbs = typeof absX === 'number' && typeof absY === 'number'
    const manualLine = validLines.get(rel.id)
    if (manualLine) {
      const stored = edges.find((edge) => edge.id === `e_${rel.id}`)?.data as { sourceCardAt?: { x: number; y: number }; targetCardAt?: { x: number; y: number } } | undefined
      const diamond = diamondOnPath(manualLine, hasAbs ? { x: absX!, y: absY! } : undefined)
      renderRels.push({
        dia, points: manualLine, diamond,
        srcCard: sourceLabel(rel), tgtCard: targetLabel(rel),
        srcCardAt: stored?.sourceCardAt || manualCardAt(manualLine, false, rel.srcId),
        tgtCardAt: stored?.targetCardAt || manualCardAt(manualLine, true, rel.tgtId),
      })
      continue
    }

    const rd = routedById.get(rel.id)
    if (!rd) continue
    renderRels.push({
      dia, points: rd.points,
      diamond: rd.diamond,
      srcCard: sourceLabel(rel), tgtCard: targetLabel(rel),
      srcCardAt: rd.srcCardAt, tgtCardAt: rd.tgtCardAt,
    })
  }

  // ====== 4. 图层容器与整体边界 ======
  const groupLayer: Primitive[] = []
  const links: Primitive[] = []
  const diamondsLayer: Primitive[] = []
  const cards: Primitive[] = []
  const entityLayer: Primitive[] = []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const acc = (x: number, y: number, w = 0, h = 0) => {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }

  // ====== 虚线分组框（最底层） ======
  const groupMembers = new Map<string, string[]>()
  entities.forEach((ent) => {
    const g = ent.data.group
    if (!g) return
    const list = groupMembers.get(g) || []
    list.push(ent.id)
    groupMembers.set(g, list)
  })
  groupMembers.forEach((ids, label) => {
    const members = ids.map(id => entityPos.get(id)!)
    const { x: gx, y: gy, w: gw, h: gh } = erGroupBox(members, label)
    groupLayer.push(rectangle(gx, gy, gw, gh, { fill: 'none', dashed: true, weight: 1 }))
    groupLayer.push(groupTitle(gx + 10, gy + 18, label))
    acc(gx, gy, gw, gh)
  })

  // ====== 4. 连线与基数（底层） ======
  renderRels.forEach((r) => {
    // Mark independent crossings so exporters can draw a bridge.
    links.push(path(r.points, 1.5, true))
    r.points.forEach((p) => acc(p[0], p[1]))
    if (r.srcCard && r.srcCardAt) {
      cards.push(card(r.srcCardAt.x, r.srcCardAt.y, r.srcCard))
    }
    if (r.tgtCard && r.tgtCardAt) {
      cards.push(card(r.tgtCardAt.x, r.tgtCardAt.y, r.tgtCard))
    }
  })

  // ====== 5. 菱形（覆盖在连线之上） ======
  renderRels.forEach(({ dia, diamond }) => {
    const cx = diamond.x
    const cy = diamond.y
    const diaHalf = diamondHalfWidth(safeLabel(dia.data))
    diamondsLayer.push(centeredShape('diamond', cx, cy, diaHalf, diaR, { weight: 2, nodeId: dia.id }))
    diamondsLayer.push(textBox(cx, cy, safeLabel(dia.data), 14, { ownerId: dia.id, centered: true, bold: true }))
    acc(cx - diaHalf, cy - diaR, diaHalf * 2, diaR * 2)
  })

  // ====== 6. 实体（最上层） ======
  entities.forEach((ent) => {
    const pos = entityPos.get(ent.id)
    if (!pos) return

    const fs = (ent.data.fontSize as number) || ER_ENTITY_FONT
    const ff = fontFamily(ent.data)
    // 直角矩形（无圆角）
    entityLayer.push(rectangle(pos.x, pos.y, pos.w, entH, { nodeId: ent.id }))
    entityLayer.push(textBox(pos.cx, pos.cy + fs * 0.35, safeLabel(ent.data), fs, { ownerId: ent.id, bold: true, family: `'SimHei', '${ff}', sans-serif` }))

    acc(pos.x, pos.y, pos.w, entH)
  })

  // 图层顺序：分组框 → 连线 → 菱形 → 基数文字 → 实体
  const items = [...groupLayer, ...links, ...diamondsLayer, ...cards, ...entityLayer]
  if (minX === Infinity) { minX = 0; minY = 0; maxX = 400; maxY = 300 }
  const pad = 40
  return scene(items, minX - pad, minY - pad, Math.max(1, maxX - minX) + pad * 2, Math.max(1, maxY - minY) + pad * 2)
}

// ====== ER 图：多表示法 ======

/** 折线 → path 的 d 属性 */

/** 折线中点（按弧长一半），用于放联系名 */
function midOfPolyline(pts: number[][]): number[] {
  return pointAlong(pts, 0.5)
}

/**
 * 折线上按弧长比例取点（frac ∈ [0,1]），用于给"联系名"找备选落点。
 *
 * 场景：联系名默认放折线中点，而折线中段常常正压在某张表格上（实测「担任」压住
 * emp_id/emp_name 两行文字）。折线两端一定在表外，所以把 25%/40%/60%/75% 也交给
 * 放置器当备选锚点，它才能把标签挪出表格。
 */
function pointAlong(pts: number[][], frac: number): number[] {
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
  const target = total * frac
  let acc = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    if (acc + d >= target) {
      const t = d > 0 ? (target - acc) / d : 0
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]
    }
    acc += d
  }
  return pts[pts.length - 1]
}

/**
 * 联系名的备选锚点：折线上 25%/40%/60%/75% 处。
 * 中点常常正落在表格/实体内部（联系名会压住里面的文字），而折线两端一定在外侧，
 * 把它们交给 makeLabelPlacer 当锚点，标签才有地方可挪。
 */
function labelAltPoints(pts: number[][]): [number, number][] {
  if (pts.length < 2) return []
  const out: [number, number][] = []
  for (const f of [0.12, 0.25, 0.4, 0.6, 0.75, 0.88]) {
    const p = pointAlong(pts, f)
    out.push([p[0], p[1] - 10])
  }
  return out
}

/** 带白色描边的文字（压在线/框上也读得清） */
function erText(x: number, y: number, label: string, size: number) {
  return textBox(Math.round(x), Math.round(y), label, size, { bold: true, halo: true })
}

function card(x: number, y: number, label: string) {
  return textBox(x, y, label, 14, { bold: true, halo: true, family: 'Arial, sans-serif', centered: true })
}

function groupTitle(x: number, y: number, label: string) {
  return textBox(x, y, label, 12, { anchor: 'start', fill: '#333' })
}

/** 虚线分组框（模块） */
function erGroupFrames(
  entities: DNode[],
  pos: Map<string, ErPlaced>,
  heightOf: (ent: DNode) => number,
) {
  const groups = new Map<string, { x: number; y: number; r: number; b: number }>()
  for (const ent of entities) {
    const g = ent.data.group
    if (!g) continue
    const p = pos.get(ent.id)
    if (!p) continue
    const box = { x: p.x, y: p.y, r: p.x + p.w, b: p.y + heightOf(ent) }
    const cur = groups.get(String(g))
    if (!cur) groups.set(String(g), { ...box })
    else {
      cur.x = Math.min(cur.x, box.x)
      cur.y = Math.min(cur.y, box.y)
      cur.r = Math.max(cur.r, box.r)
      cur.b = Math.max(cur.b, box.b)
    }
  }
  const out: Primitive[] = []
  const pad = 26
  for (const [name, g] of groups) {
    const x = g.x - pad
    const y = g.y - pad - 6
    const w = Math.max(g.r - g.x + pad * 2, Math.ceil(textWidth(name, 12)) + 24)
    const h = g.b - g.y + pad * 2 + 6
    out.push(rectangle(Math.round(x), Math.round(y), Math.round(w), Math.round(h), { fill: 'none', dashed: true, weight: 1.2 }))
    out.push(groupTitle(Math.round(x + 10), Math.round(y + 16), name))
  }
  return out
}

/**
 * 浮动标签放置：先试给定点，再沿法向/沿线小幅偏移，尽量不与"已经放好的标签"重叠。
 *
 * 需要的场景：寻线引擎已经把基数标注放好了，而"联系名"是渲染层后放的 ——
 * 两者互不知情就会压在一起（同一条联系的中点、以及同一对实体的多条联系尤其明显）。
 */
function makeLabelPlacer(
  avoidBoxes: { x: number; y: number; w: number; h: number }[] = [],
  anchor: 'middle' | 'alphabetic' = 'alphabetic',
) {
  const placed: { x: number; y: number; w: number; h: number }[] = []
  /**
   * 估算文字的"实际渲染盒"。
   * 基数/联系名都带 4px 白色描边（paint-order: stroke），而 getBBox 会把描边算进去 ——
   * 只按 measureText 估宽会让"看起来已经避开"的标签实际仍有 1~2px 相交
   * （实测「N」压住联系名「发布」148px²）。这里把描边计入，并按锚点方式摆正盒子：
   * middle = dominant-baseline:middle（基数标注）；alphabetic = 常规基线（erText）。
   */
  const boxOf = (x: number, y: number, text: string, size: number) => {
    const w = textWidth(text, size) + 4
    const h = size * 1.15 + 4
    const top = anchor === 'middle' ? y - h / 2 : y - size * 0.8 - 2
    return { x: x - w / 2, y: top, w, h }
  }
  /** 两个盒子（各外扩 m/2，等价于旧实现里"留 m 净空"）的重叠面积；0 = 互不干扰 */
  const overlapArea = (
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
    m: number,
  ) => {
    const ox = Math.min(a.x + a.w + m / 2, b.x + b.w + m / 2) - Math.max(a.x - m / 2, b.x - m / 2)
    const oy = Math.min(a.y + a.h + m / 2, b.y + b.h + m / 2) - Math.max(a.y - m / 2, b.y - m / 2)
    return ox > 0 && oy > 0 ? ox * oy : 0
  }
  const costOf = (a: { x: number; y: number; w: number; h: number }) => {
    let c = 0
    for (const b of placed) c += overlapArea(a, b, 2)
    // 实体框 / 表格行文字代价 ×2：宁可离自己的连线远一点，也不要压住图形里的文字
    for (const b of avoidBoxes) c += overlapArea(a, b, 4) * 2
    return c
  }
  return {
    /** 预占位（寻线引擎放好的基数标注） */
    reserve(x: number, y: number, text: string, size: number) {
      placed.push(boxOf(x, y, text, size))
    },
    /**
     * 放置一个浮动标签。
     * @param alts 备选锚点（例如折线上 25%/75% 处的点）—— 主锚点周围全被占满时用它们。
     * 所有候选都冲突时**不再退回主锚点**（那正是"联系名压住表格行文字"的来源），
     * 而是取重叠面积最小的那个候选。
     */
    place(x: number, y: number, text: string, size: number, alts: [number, number][] = []): { x: number; y: number } {
      const w = textWidth(text, size)
      // 阶梯要"够长"：寻线引擎在候选全被挡住时会兜底把标注放回原处（默认示例实测有基数
      // 标注落在表框内部、离最近空位 >60px），旧阶梯最多只能挪 64px，于是两个标签一起
      // 卡在表里互相压住（「N」压「发布」148px²）。这里把纵向扩到 ±128、横向扩到 ±(w+100)。
      const ladder: [number, number][] = [
        [0, 0], [0, -16], [0, 16], [0, -30], [0, 30], [0, -46], [0, 46], [0, -64], [0, 64],
        [0, -96], [0, 96], [0, -128], [0, 128],
        [-w / 2 - 10, 0], [w / 2 + 10, 0],
        [-w / 2 - 10, -16], [w / 2 + 10, -16], [-w / 2 - 10, 16], [w / 2 + 10, 16],
        [-w / 2 - 24, -30], [w / 2 + 24, -30], [-w / 2 - 24, 30], [w / 2 + 24, 30],
        [-w / 2 - 40, -46], [w / 2 + 40, -46], [-w / 2 - 40, 46], [w / 2 + 40, 46],
        [-w / 2 - 56, -64], [w / 2 + 56, -64], [-w / 2 - 56, 64], [w / 2 + 56, 64],
        [-w / 2 - 72, -96], [w / 2 + 72, -96], [-w / 2 - 72, 96], [w / 2 + 72, 96],
        [-w / 2 - 100, -128], [w / 2 + 100, -128], [-w / 2 - 100, 128], [w / 2 + 100, 128],
      ]
      const anchors: [number, number][] = [[x, y], ...alts]
      let best: { x: number; y: number; box: { x: number; y: number; w: number; h: number } } | null = null
      let bestCost = Infinity
      for (const [ax, ay] of anchors) {
        for (const [dx, dy] of ladder) {
          const cand = boxOf(ax + dx, ay + dy, text, size)
          const c = costOf(cand)
          if (c === 0) {
            placed.push(cand)
            return { x: ax + dx, y: ay + dy }
          }
          if (c < bestCost) {
            bestCost = c
            best = { x: ax + dx, y: ay + dy, box: cand }
          }
        }
      }
      placed.push(best!.box)
      return { x: best!.x, y: best!.y }
    },
  }
}

/** A star with leaves above and below needs ordered lanes even when the
 * notation changes the sizes of its entity boxes. */
function routeSpread(boxes: ERBoxInput[], relations: ERRelationInput[], avoidDiamonds = false) {
  const options = { spreadAnchors: true, separateOverlaps: true, avoidDiamonds }
  if (relations.length >= 6 && boxes.length === relations.length + 1) {
    const first = relations[0]
    const hub = [first.srcId, first.tgtId].find(id => relations.every(r => (r.srcId === id) !== (r.tgtId === id)))
    const members = new Set(relations.flatMap(r => [r.srcId, r.tgtId]))
    if (hub && members.size === boxes.length && boxes.every(b => members.has(b.id))) {
      const fanLines = orthogonalLines(new Map(boxes.map(b => [b.id, b])), relations)
      return routeRelations(boxes, relations, { ...options, fanLines })
    }
  }
  return routeRelations(boxes, relations, options)
}

function prepareEr(
  nodes: DNode[],
  edges: Edge[],
  heightOf: (ent: DNode) => number = () => 44,
) {
  const entities = autoErGrid(nodes.filter((n) => n.type === 'erEntity'), edges)
  const diamonds = nodes.filter((n) => n.type === 'erDiamond')
  const entWOf = (ent: DNode) =>
    estimateEntityWidth(String(ent.data.label || ''), (ent.data.fontSize as number) || ER_ENTITY_FONT)
  const pos = placeErEntities(entities, entWOf, heightOf)
  const { relations } = collectERRelations(
    diamonds.map((d) => ({ id: d.id, label: String(d.data.label || '') })),
    edges.map((e) => ({ id: e.id, source: e.source, target: e.target, data: e.data as Record<string, unknown> | undefined })),
  )
  const routed = routeSpread(
    entities.map((ent) => {
      const p = pos.get(ent.id)
      return { id: ent.id, x: p ? p.x : 0, y: p ? p.y : 0, w: p ? p.w : 120, h: heightOf(ent) }
    }),
    relations,
  )
  return { entities, diamonds, pos, relations, routed, entWOf }
}

/** 表示法二：只有实体连接 —— 不画菱形，实体之间直接连线，两端标基数，线中段标联系名 */
function layoutDirect(nodes: DNode[], edges: Edge[]) {
  const { entities, pos, relations, routed } = prepareEr(nodes, edges)
  const entH = 44

  const placer = makeLabelPlacer(
    entities.map((ent) => {
      const p = pos.get(ent.id)!
      return { x: p.x, y: p.y, w: p.w, h: entH }
    }),
  )
  // 先占住寻线引擎放好的基数标注，再放联系名，避免两者叠在一起
  for (const rd of routed) {
    const rel = relations.find((r) => r.id === rd.id)
    if (rel?.srcCard && rd.srcCardAt) placer.reserve(rd.srcCardAt.x, rd.srcCardAt.y, sourceLabel(rel), 13)
    if (rel?.tgtCard && rd.tgtCardAt) placer.reserve(rd.tgtCardAt.x, rd.tgtCardAt.y, targetLabel(rel), 13)
  }

  const paths: Primitive[] = []
  const labels: Primitive[] = []
  for (const rd of routed) {
    const rel = relations.find((r) => r.id === rd.id)
    paths.push(path(rd.points))
    if (rel?.srcCard && rd.srcCardAt) labels.push(erText(rd.srcCardAt.x, rd.srcCardAt.y, sourceLabel(rel), 13))
    if (rel?.tgtCard && rd.tgtCardAt) labels.push(erText(rd.tgtCardAt.x, rd.tgtCardAt.y, targetLabel(rel), 13))
    if (rel?.label) {
      const mid = midOfPolyline(rd.points)
      const at = placer.place(mid[0], mid[1] - 10, rel.label, 12, labelAltPoints(rd.points))
      labels.push(erText(at.x, at.y, rel.label, 12))
    }
  }

  const frames = erGroupFrames(entities, pos, () => entH)
  const boxes: Primitive[] = []
  for (const ent of entities) {
    const p = pos.get(ent.id)
    if (!p) continue
    boxes.push(rectangle(p.x, p.y, p.w, entH, { nodeId: ent.id }))
    boxes.push(textBox(p.cx, p.y + entH / 2 + 5, safeLabel(ent.data), ER_ENTITY_FONT, { ownerId: ent.id, bold: true }))
  }

  const bb = bounds([
    ...Array.from(pos.values()).map((p) => ({ x: p.x, y: p.y, w: p.w, h: entH })),
    ...routed.flatMap((rd) => rd.points.map((pt) => ({ x: pt[0], y: pt[1], w: 0, h: 0 }))),
  ])
  const pad = 40
  return scene([...frames, ...paths, ...labels, ...boxes], bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2)
}

/**
 * 表示法三：实体 + 字段环绕（教材式 E-R 图）。
 *
 * 先按字段尺寸预留空间，确定实体间的联系和菱形，再沿空闲扇区摆放字段。
 * 字段连接独立选择正交端口和折点，两端基数最后避让字段椭圆。
 */
function layoutAttribute(nodes: DNode[], edges: Edge[]) {
  const entities = autoErGrid(nodes.filter((n) => n.type === 'erEntity'), edges)
  const diamonds = nodes.filter((n) => n.type === 'erDiamond')
  const fieldsOf = (ent: DNode) => ((ent.data.fields as ERField[] | undefined) || [])
  const labelOf = (f: ERField) => (f.type ? `${f.name}: ${f.type}` : f.name)
  const rxOf = (text: string) => Math.max(34, Math.ceil(erTextWidth(text, 12) / 2) + 11)
  const RY = 17
  const ENT_H = 40
  const entWOf = (ent: DNode) =>
    Math.max(90, erTextWidth(String(ent.data.label || '')) + 30)
  const diaR = 16
  const diaHalf = 28

  // ── 1) 实体定位（四种表示法共用） ──
  const pos = placeErEntities(entities, entWOf, () => ENT_H)

  /**
   * 环的半径 = 三者取最大：
   *   · 容下实体框（半对角线 + 余量）与最长的字段椭圆（否则椭圆会压在实体框上）；
   *   · 按"整圈可用弧长"容纳全部字段的保守估计（可用弧只按 80% 算 —— 剩下 20% 留给连线出口）。
   *
   * **不再设硬顶**（原来是 RING_MAX = 240）：字段多/字段长时半径随需求增大。
   * 硬顶 + "兜底全塞进第一个扇区"正是 42 字段表 82 组椭圆相交（最深 9641px²）的根因；
   * 半径变大只是画布变大（容器可横向滚动、字号不变），不会再让椭圆互相重叠。
   */
  const RING_USABLE_ARC = Math.PI * 2 * 0.8
  /** 相邻字段椭圆包围盒之间要留的净空（吸收坐标取整带来的 ±0.5px 误差） */
  const ELLIPSE_GAP = 2
  const baseRing = (ent: DNode) => {
    const fs = fieldsOf(ent)
    if (!fs.length) return { a: 0, rxMax: 0 }
    const rx = fs.map((f) => rxOf(labelOf(f)))
    let rxMax = 0
    for (const v of rx) rxMax = Math.max(rxMax, v)
    let needSum = 0
    for (let i = 1; i < rx.length; i++) needSum += rx[i] + rx[i - 1] + ELLIPSE_GAP
    const half = Math.hypot(entWOf(ent) / 2, ENT_H / 2)
    const aBase = Math.max(Math.ceil(half) + rxMax + 14, 84 + 11 * fs.length)
    const aFit = needSum > 0 ? Math.ceil(needSum / RING_USABLE_ARC) : 0
    return { a: Math.max(aBase, aFit), rxMax }
  }

  // ── 2) 把"实体 + 字段环"当作一个单元做分离，避免环与环相撞 ──
  // 绝对坐标与网格坐标都可能太挤：默认 ER 数据的行距只有 130~160px，而环的直径动辄 300px+。
  const unitOf = new Map<string, { hw: number; hh: number }>()
  entities.forEach((ent) => {
    const { a, rxMax } = baseRing(ent)
    unitOf.set(ent.id, {
      hw: Math.max(entWOf(ent) / 2, a + rxMax),
      hh: Math.max(ENT_H / 2, a + RY),
    })
  })
  // 按字段环的外接框展开网格，保持整行、整列对齐，给分组标题留出空隙。
  if (entities.every(e => e.data.x == null && e.data.y == null && (e.data.row != null || entities.length <= 2))) {
    const cols = Math.max(2, Math.ceil(Math.sqrt(entities.length)))
    const dx = Math.max(0, ...Array.from(unitOf.values(), u => u.hw * 2)) + 48
    const dy = Math.max(0, ...Array.from(unitOf.values(), u => u.hh * 2)) + 76
    entities.forEach((e, i) => {
      const p = pos.get(e.id)!
      p.cx = Number(e.data.col ?? i % cols) * dx
      p.cy = Number(e.data.row ?? Math.floor(i / cols)) * dy
      p.x = p.cx - p.w / 2
      p.y = p.cy - p.h / 2
    })
  }
  {
    const SEP = 24
    for (let it = 0; it < 80; it++) {
      let moved = false
      for (let i = 0; i < entities.length; i++) {
        for (let j = i + 1; j < entities.length; j++) {
          const A = pos.get(entities[i].id)
          const B = pos.get(entities[j].id)
          if (!A || !B) continue
          const ua = unitOf.get(entities[i].id)!
          const ub = unitOf.get(entities[j].id)!
          const dx = B.cx - A.cx
          const dy = B.cy - A.cy
          const ox = ua.hw + ub.hw + SEP - Math.abs(dx)
          const oy = ua.hh + ub.hh + SEP - Math.abs(dy)
          if (ox <= 0 || oy <= 0) continue
          moved = true
          // 沿"重叠更小"的那个轴分开，位移在两者间均摊
          if (ox < oy) {
            const s = (dx >= 0 ? 1 : -1) * (ox / 2 + 0.5)
            A.x -= s; A.cx -= s; B.x += s; B.cx += s
          } else {
            const s = (dy >= 0 ? 1 : -1) * (oy / 2 + 0.5)
            A.y -= s; A.cy -= s; B.y += s; B.cy += s
          }
        }
      }
      if (!moved) break
    }
  }

  const boxesOf = () =>
    entities.map((ent) => {
      const p = pos.get(ent.id)!
      return { id: ent.id, x: p.x, y: p.y, w: p.w, h: ENT_H }
    })

  // ── 3) 联系解析 ──
  const { relations } = collectERRelations(
    diamonds.map((d) => ({ id: d.id, label: String(d.data.label || '') })),
    edges.map((e) => ({ id: e.id, source: e.source, target: e.target, data: e.data as Record<string, unknown> | undefined })),
  )

  interface AttrSpot { f: ERField; x: number; y: number; rx: number }
  type Routed = ReturnType<typeof routeRelations>

  /**
   * 由一次寻线结果推出"每个实体在环带附近被连线占用了哪些方向"。
   *
   * 只看"第一个航点"是不够的：连线出去之后还会拐弯，后面那几段照样会扫过环带上的
   * 字段椭圆（实测正是由此产生 26 个"连线压椭圆"的采样点）。这里改为**沿折线密集采样**，
   * 只收"半径落在环带 [a-RY-14, a+RY+14] 之间"的采样点 —— 正好是字段椭圆所在的那一圈，
   * 于是被占用的方向是"连线真正经过的角度"，与字段摆位严丝合缝。
   */
  const exitsFrom = (routed: Routed) => {
    const exits = new Map<string, number[]>()
    const push = (id: string, ang: number) => {
      const list = exits.get(id)
      if (list) list.push(ang)
      else exits.set(id, [ang])
    }
    for (const rd of routed) {
      if (rd.points.length < 2) continue
      const rel = relations.find((r) => r.id === rd.id)
      if (!rel) continue
      for (const entId of [rel.srcId, rel.tgtId]) {
        const p = pos.get(entId)
        const ent = entities.find((e) => e.id === entId)
        if (!p || !ent) continue
        const { a } = baseRing(ent)
        const outer = a + RY + 14
        const inner = Math.max(Math.hypot(p.w / 2, ENT_H / 2) + 6, a - RY - 14)
        for (let i = 0; i + 1 < rd.points.length; i++) {
          const [x1, y1] = rd.points[i]
          const [x2, y2] = rd.points[i + 1]
          const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 12))
          for (let k = 0; k <= n; k++) {
            const x = x1 + ((x2 - x1) * k) / n
            const y = y1 + ((y2 - y1) * k) / n
            const d = Math.hypot(x - p.cx, y - p.cy)
            if (d >= inner && d <= outer) push(entId, Math.atan2(y - p.cy, x - p.cx))
          }
        }
      }
    }
    return exits
  }

  /** 该实体"没有连线出去"的方向区间（按宽度降序） */
  const freeSectorsOf = (list: number[]): [number, number][] => {
    if (!list.length) return []
    const PAD_ANG = 0.42
    const TAU = Math.PI * 2
    const blocks: [number, number][] = []
    for (const a of list) {
      let s = a - PAD_ANG
      let e = a + PAD_ANG
      while (s < 0) { s += TAU; e += TAU }
      while (s >= TAU) { s -= TAU; e -= TAU }
      blocks.push([s, e])
    }
    blocks.sort((x, y) => x[0] - y[0])
    const merged: [number, number][] = []
    for (const b of blocks) {
      const last = merged[merged.length - 1]
      if (last && b[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], b[1])
      else merged.push([b[0], b[1]])
    }
    // 跨 0 的首尾合并
    if (merged.length > 1 && merged[0][0] <= 1e-9 && merged[merged.length - 1][1] >= TAU - 1e-9) {
      merged[merged.length - 1][1] = merged[0][1] + TAU
      merged.shift()
    }
    const free: [number, number][] = []
    for (let i = 0; i < merged.length; i++) {
      const s = merged[i][1]
      const e = i + 1 < merged.length ? merged[i + 1][0] : merged[0][0] + TAU
      if (e - s > 1e-6) free.push([s, e])
    }
    return free.sort((x, y) => y[1] - y[0] - (x[1] - x[0]))
  }

  /** 摆放字段并记录各椭圆的外接框，供基数标注避让。 */
  const placeFans = (routed: Routed) => {
    const exits = exitsFrom(routed)
    const attrOf = new Map<string, AttrSpot[]>()

    /**
     * 候选角度：空闲扇区优先（宽度降序、从扇区中心向两侧交替推进 —— 保持"字段贴着排成一簇"
     * 的教材外观），全部扇区扫完后**兜底再扫整圈**。
     *
     * 兜底扫整圈是必需的一道安全网：只要圆环上还有位置就一定能找到，绝不会像旧实现那样
     * 把剩余字段无脑塞进第一个扇区（42 字段时 82 组椭圆相交的直接原因）。
     */
    const candidateAngles = (sectors: [number, number][]): number[] => {
      const STEP = 0.006
      const TAU = Math.PI * 2
      const out: number[] = []
      for (const [s0, s1] of sectors) {
        const mid = (s0 + s1) / 2
        const half = (s1 - s0) / 2 - 0.02
        for (let k = 0; k * STEP <= half; k++) {
          out.push(mid + k * STEP)
          if (k) out.push(mid - k * STEP)
        }
      }
      for (let k = 0; k * STEP < TAU; k++) out.push(-Math.PI / 2 + k * STEP)
      return out
    }

    /**
     * 该位置放一个字段椭圆，是否会被某条联系折线穿过。
     *
     * 前面已经用"环带占用角度"避开了连线，但那条路只保证**本实体的**连线不占用
     * 扇区方向 —— 别的实体的连线仍可能从这片扇区穿过去（实测残留 1 个椭圆被穿）。
     * 所以这里直接拿最终折线做一次精确检查。
     */
    // 正交线段和椭圆外接框直接求交，避免采样漏检，也无需限制只检查前几个角度。
    const lineHits = (cx: number, cy: number, rx: number) => {
      for (const rd of routed) {
        if (Math.abs(rd.diamond.x - cx) < diaHalf + rx + 4 && Math.abs(rd.diamond.y - cy) < diaR + RY + 4) return true
        for (let i = 1; i < rd.points.length; i++) {
          const [x1, y1] = rd.points[i - 1], [x2, y2] = rd.points[i]
          if (Math.min(x1, x2) <= cx + rx + 4 && Math.max(x1, x2) >= cx - rx - 4 &&
              Math.min(y1, y2) <= cy + RY + 4 && Math.max(y1, y2) >= cy - RY - 4) return true
        }
      }
      return false
    }

    entities.forEach((ent) => {
      const fs = fieldsOf(ent)
      if (!fs.length) return
      const p = pos.get(ent.id)!
      const { a } = baseRing(ent)
      const rx = fs.map((f) => rxOf(labelOf(f)))

      // 先选可直接水平、垂直连接的四个方向，再向空闲扇区展开。
      const exitList = exits.get(ent.id) || []
      const sectors = freeSectorsOf(exitList)
      const cands = [-Math.PI / 2, 0, Math.PI / 2, Math.PI]
      if (!exitList.length) {
        for (let i = 0; i < fs.length; i++) cands.push(-Math.PI / 2 + (Math.PI * 2 * i) / fs.length)
      }
      cands.push(...candidateAngles(sectors))

      const spots: AttrSpot[] = []
      /** 与已放置字段椭圆的包围盒是否相交（与验收口径一致），并留 ELLIPSE_GAP 净空吸收取整误差 */
      const hitsSpot = (x: number, y: number, r: number) =>
        spots.some(
          (s) =>
            Math.abs(x - s.x) < r + s.rx + ELLIPSE_GAP &&
            Math.abs(y - s.y) < RY * 2 + ELLIPSE_GAP,
        )

      // 先遍历本圈的空闲扇区，确实放不下时才增加半径。
      fs.forEach((f, i) => {
        let best: { x: number; y: number } | null = null
        let radius = a
        for (let round = 0; round < 24 && !best; round++) {
          for (const t of cands) {
            const x = p.cx + radius * Math.cos(t)
            const y = p.cy + radius * Math.sin(t)
            if (hitsSpot(x, y, rx[i]) || lineHits(x, y, rx[i])) continue
            best = { x, y }
            break
          }
          if (!best) radius += Math.max(40, RY * 3)
        }
        if (!best) {
          // 理论不可达（整圈可用时半径 a 就能放下全部字段）；保底仍取不同角度，不留重叠。
          const t = -Math.PI / 2 + (Math.PI * 2 * i) / Math.max(1, fs.length)
          best = { x: p.cx + radius * Math.cos(t), y: p.cy + radius * Math.sin(t) }
        }
        spots.push({ f, x: best.x, y: best.y, rx: rx[i] })
      })
      attrOf.set(ent.id, spots)
    })

    const obstacles = [...attrOf.values()].flatMap(spots => spots.map(s => ({
      x: Math.round(s.x) - s.rx, y: Math.round(s.y) - RY, w: s.rx * 2, h: RY * 2,
    })))
    return { attrOf, obstacles }
  }

  // 先固定实体间的联系与菱形，字段候选已逐段检查最终路径，避免重排时将菱形挤回实体。
  const routed = routeSpread(boxesOf(), relations, true)
  const fans = placeFans(routed)
  const attrOf = fans.attrOf
  const routedById = new Map(routed.map((r) => [r.id, r]))
  const diaById = indexErDiamonds(diamonds)

  // ── 5) 绘制 ──
  const groupLayer: Primitive[] = []
  const fieldLinks: Primitive[] = []
  const fieldLayer: Primitive[] = []
  const links: Primitive[] = []
  const diamondsLayer: Primitive[] = []
  const cards: Primitive[] = []
  const entityLayer: Primitive[] = []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const acc = (x: number, y: number, w = 0, h = 0) => {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }

  // 分组虚线框：范围取"实体 + 字段环"的包围盒，虚线不会横切字段
  const groupMembers = new Map<string, string[]>()
  entities.forEach((ent) => {
    const g = ent.data.group
    if (!g) return
    const list = groupMembers.get(g) || []
    list.push(ent.id)
    groupMembers.set(g, list)
  })
  groupMembers.forEach((ids, label) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const id of ids) {
      const q = pos.get(id)
      if (!q) continue
      x0 = Math.min(x0, q.x)
      x1 = Math.max(x1, q.x + q.w)
      y0 = Math.min(y0, q.y)
      y1 = Math.max(y1, q.y + q.h)
      for (const spot of attrOf.get(id) ?? []) {
        x0 = Math.min(x0, spot.x - spot.rx)
        x1 = Math.max(x1, spot.x + spot.rx)
        y0 = Math.min(y0, spot.y - RY)
        y1 = Math.max(y1, spot.y + RY)
      }
    }
    if (x0 === Infinity) return
    const pad = 24
    const header = 26
    const gx = x0 - pad
    const gy = y0 - pad - header
    const gw = Math.max(x1 - x0 + pad * 2, Math.round(textWidth(label, 12)) + 40)
    const gh = y1 - y0 + pad * 2 + header
    groupLayer.push(rectangle(gx, gy, gw, gh, { fill: 'none', dashed: true, weight: 1 }))
    groupLayer.push(groupTitle(gx + 10, gy + 18, label))
    acc(gx, gy, gw, gh)
  })

  // 字段在实体框边缘分配端口，正交连至椭圆边界。
  entities.forEach((ent) => {
    const spots = attrOf.get(ent.id)
    if (!spots) return
    const p = pos.get(ent.id)!
    const owner = { x: p.x, y: p.y, w: p.w, h: p.h }
    for (const points of routeFieldLinks(owner, spots, RY, routed)) fieldLinks.push(path(points, 1.2))
    for (const s of spots) {

      fieldLayer.push(centeredShape('ellipse', Math.round(s.x), Math.round(s.y), s.rx, RY, { weight: 1.2, dashed: s.f.fk }))
      fieldLayer.push(textBox(Math.round(s.x), Math.round(s.y + 4), labelOf(s.f), 12, { underline: s.f.pk }))
      acc(s.x - s.rx, s.y - RY, s.rx * 2, RY * 2)
    }
  })

  /**
   * 基数标注放置器：寻线引擎只保证标注之间不重叠，不知道实体名文字与联系菱形的位置，
   * 于是标注会压住实体名（实测「N」「1」压住「会议记录表」「员工主表（yuangong）」）。
   * 这里把实体框、实体名、联系名一起登记为障碍，标注只在必要时做小幅平移。
   */
  const cardPlacer = makeLabelPlacer(
    [...boxesOf(), ...fans.obstacles, ...routed.map(r => ({
      x: r.diamond.x - diaHalf, y: r.diamond.y - diaR, w: diaHalf * 2, h: diaR * 2,
    }))],
    'middle',
  )
  entities.forEach((ent) => {
    const q = pos.get(ent.id)!
    cardPlacer.reserve(q.cx, q.cy + 5, String(ent.data.label || ''), ER_ENTITY_FONT)
  })
  for (const rel of relations) {
    const rd = routedById.get(rel.id)
    const dia = diaById.get(rel.id)
    if (!rd || !dia) continue
    cardPlacer.reserve(rd.diamond.x, rd.diamond.y, safeLabel(dia.data), 13)
  }

  // 联系连线 + 两端基数
  for (const rel of relations) {
    const rd = routedById.get(rel.id)
    if (!rd) continue
    links.push(path(rd.points))
    for (const pt of rd.points) acc(pt[0], pt[1])
    if (rel.srcCard && rd.srcCardAt) {
      const at = cardPlacer.place(rd.srcCardAt.x, rd.srcCardAt.y, sourceLabel(rel), 14)
      cards.push(card(at.x, at.y, sourceLabel(rel)))
    }
    if (rel.tgtCard && rd.tgtCardAt) {
      const at = cardPlacer.place(rd.tgtCardAt.x, rd.tgtCardAt.y, targetLabel(rel), 14)
      cards.push(card(at.x, at.y, targetLabel(rel)))
    }
  }

  // 菱形（联系）
  for (const rel of relations) {
    const rd = routedById.get(rel.id)
    const dia = diaById.get(rel.id)
    if (!rd || !dia) continue
    const cx = rd.diamond.x
    const cy = rd.diamond.y
    diamondsLayer.push(centeredShape('diamond', cx, cy, diaHalf, diaR, { weight: 2, nodeId: dia.id }))
    diamondsLayer.push(textBox(cx, cy, safeLabel(dia.data), 13, { ownerId: dia.id, centered: true, bold: true }))
    acc(cx - diaHalf, cy - diaR, diaHalf * 2, diaR * 2)
  }

  // 实体（最上层）
  entities.forEach((ent) => {
    const q = pos.get(ent.id)
    if (!q) return
    entityLayer.push(rectangle(q.x, q.y, q.w, ENT_H, { nodeId: ent.id }))
    entityLayer.push(textBox(q.cx, q.cy + 5, safeLabel(ent.data), ER_ENTITY_FONT, { ownerId: ent.id, bold: true }))
    acc(q.x, q.y, q.w, ENT_H)
  })

  // 图层：分组框 → 字段连线 → 联系连线 → 字段椭圆/文字 → 菱形 → 基数 → 实体
  const items = [...groupLayer, ...fieldLinks, ...links, ...fieldLayer, ...diamondsLayer, ...cards, ...entityLayer]
  if (minX === Infinity) { minX = 0; minY = 0; maxX = 400; maxY = 300 }
  const pad = 40
  return scene(
    items,
    Math.round(minX - pad),
    Math.round(minY - pad),
    Math.round(Math.max(1, maxX - minX) + pad * 2),
    Math.round(Math.max(1, maxY - minY) + pad * 2),
  )
}

/** 表示法四：表格型（标题行 + 字段行，表与表之间直连） */
function layoutTable(nodes: DNode[], edges: Edge[]) {
  const HEAD = 30
  const ROW = 22
  const fieldsOf = (ent: DNode) => ((ent.data.fields as ERField[] | undefined) || [])
  const labelOf = (ent: DNode) => String(ent.data.label || '')
  const rowText = (f: ERField) => `${f.name}${f.type ? ': ' + f.type : ''}${f.pk || f.fk ? '  PK FK' : ''}`

  const widthOf = (ent: DNode) => {
    const rows = fieldsOf(ent).map((f) => erTextWidth(rowText(f), 12))
    const title = erTextWidth(labelOf(ent), 14)
    return Math.max(180, Math.round(Math.max(title + 40, ...rows, 0)) + 28)
  }
  const heightOf = (ent: DNode) => HEAD + fieldsOf(ent).length * ROW + 6

  const entities = nodes.filter((n) => n.type === 'erEntity')
  const diamonds = nodes.filter((n) => n.type === 'erDiamond')

  // ── 正方排布（√n 列）+ 中心向外填位 ──
  // 表格型里枢纽表常常连着大半张图（例：users 参与全部 11 条联系）。若按声明顺序逐行铺开，
  // 枢纽会落在角落、其余表全在它一侧 —— 所有连线从同一个角往外扇，通道被压在同一条带上
  // （实测单通道并发 9 条、共线重叠 5510px）。这里保持"正方外形"不变，
  // 但格子按"到网格中心的距离"认领、实体按从枢纽 BFS 展开的顺序落位：
  // 枢纽居中、邻居围成一圈，连线变短且分散到四个方向。
  // 压缩稀疏网格索引，用各行列的实际表尺寸换算位置。
  const grid = entities.length > 0 && entities.every(e => Number.isFinite(e.data.row) && Number.isFinite(e.data.col))
  const axis = (key: 'row' | 'col') => [...new Set(entities.map(e => Number(e.data[key])))].sort((a,b) => a-b)
  const gridCols = axis('col'), gridRows = axis('row')
  const cols = grid ? gridCols.length : Math.max(1, Math.ceil(Math.sqrt(entities.length)))
  const rows = grid ? gridRows.length : Math.max(1, Math.ceil(entities.length / cols))

  const ringAssign = grid ? new Map<string, { r: number; c: number }>() : erHubGrid(entities, edges, rows, cols)
  const declAssign = new Map<string, { r: number; c: number }>()
  entities.forEach((ent, i) => declAssign.set(ent.id, { r: Math.floor(i / cols), c: i % cols }))

  const { relations } = collectERRelations(
    diamonds.map((d) => ({ id: d.id, label: String(d.data.label || '') })),
    edges.map((e) => ({ id: e.id, source: e.source, target: e.target, data: e.data as Record<string, unknown> | undefined })),
  )
  // 表格型的表框比陈氏实体大得多、且枢纽表往往连着大半张图：
  // 出口锚点沿边错开（不再全部挤在边中点），并让不同来源的连线也互相分道。
  const routeOpts = { spreadAnchors: true, separateOverlaps: true }

  // 列宽取该列最宽的表、行高取该行最高的表，保证表格大小不一时也不互相压住。
  const H_GAP = 100
  // A wide grid needs room for nested lanes above and below the hub.
  const V_GAP = grid && rows === 3 ? Math.max(90, Math.min(300, Math.ceil(entities.length / rows) * 30)) : 90

  /**
   * 实体在配置里的绝对坐标（x、y 同时为数字才认）。
   *
   * 表格型此前完全无视 x/y，永远按自己的网格排出 100/415/734/1049 @y=60 —— 用户在
   * 编辑器里排好的位置（AI 布局 / SQL 导入的 layoutErEntities 结果）被丢掉。
   * 规则：**有 x/y 就用 x/y 当表框左上角；缺失才落到网格**；网格位若与已有表框相撞再向下让位。
   */
  const absOf = (ent: DNode): { x: number; y: number } | null => {
    const x = ent.data.x
    const y = ent.data.y
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null
  }
  const allAbs = entities.length > 0 && entities.every((ent) => absOf(ent) !== null)

  const layoutOf = (assign: Map<string, { r: number; c: number }>) => {
    const colW = new Array(cols).fill(180)
    const rowH = new Array(rows).fill(120)
    entities.forEach((ent) => {
      const cell = assign.get(ent.id)
      if (!cell || absOf(ent)) return
      colW[cell.c] = Math.max(colW[cell.c], widthOf(ent))
      rowH[cell.r] = Math.max(rowH[cell.r], heightOf(ent))
    })
    const colX: number[] = []
    let accX = 100
    for (let c = 0; c < cols; c++) {
      colX[c] = accX
      accX += colW[c] + H_GAP
    }
    const rowY: number[] = []
    let accY = 60
    for (let r = 0; r < rows; r++) {
      rowY[r] = accY
      accY += rowH[r] + V_GAP
    }
    const placed = new Map<string, ErPlaced>()
    const taken: { x: number; y: number; w: number; h: number }[] = []
    const GAP = 6
    /**
     * 与已落位表框相交时**保持 x 不变、向下让到"相交框底部 + GAP"**（最小让位）。
     * 配置坐标是给陈氏小框（高 40）排的，表格型表高 124~190，直接照搬会互相压住：
     * 默认示例 admin/meeting、salary/todo/message 等 3 组表框相交。让位后 0 相交、0 文字重叠，
     * 且绝大多数表 rect.x/y 仍精确等于配置坐标（单表/无冲突配置 100% 精确）。
     */
    const settleY = (x: number, y0: number, w: number, h: number) => {
      let y = y0
      for (let k = 0; k < 40; k++) {
        const hit = taken.filter(
          (b) => !(x + w + GAP <= b.x || b.x + b.w + GAP <= x || y + h + GAP <= b.y || b.y + b.h + GAP <= y),
        )
        if (!hit.length) break
        y = Math.max(...hit.map((b) => b.y + b.h)) + GAP
      }
      return y
    }
    const put = (ent: DNode, x: number, y: number) => {
      const w = widthOf(ent)
      const h = heightOf(ent)
      placed.set(ent.id, { x, y, w, h, cx: x + w / 2, cy: y + h / 2 })
      taken.push({ x, y, w, h })
    }
    // 1) 有 x/y 的实体：按配置坐标摆放（x 精确保留），只在相撞时向下最小让位
    entities.forEach((ent) => {
      const ab = absOf(ent)
      if (!ab) return
      put(ent, ab.x, settleY(ab.x, ab.y, widthOf(ent), heightOf(ent)))
    })
    // 2) 缺坐标的走网格；同样只在与已落位表框相撞时向下让位
    entities.forEach((ent) => {
      const cell = assign.get(ent.id)
      if (!cell || absOf(ent)) return
      const x = colX[cell.c] + (colW[cell.c] - widthOf(ent)) / 2
      const y = rowY[cell.r] + (rowH[cell.r] - heightOf(ent)) / 2
      put(ent, x, settleY(x, y, widthOf(ent), heightOf(ent)))
    })
    return placed
  }
  const boxesOf = (placed: Map<string, ErPlaced>) =>
    entities.map((ent) => {
      const q = placed.get(ent.id)!
      return { id: ent.id, x: q.x, y: q.y, w: q.w, h: q.h }
    })

  const gridAssign = new Map(entities.map(e => [e.id, {
    r: gridRows.indexOf(Number(e.data.row)), c: gridCols.indexOf(Number(e.data.col)),
  }]))
  let pos = layoutOf(grid ? gridAssign : ringAssign)
  // 全部实体都有绝对坐标时，两种网格候选结果完全一样，不必再跑寻线评分
  if (relations.length > 0 && entities.length <= 60 && !allAbs && !grid) {
    let bestCost = Infinity
    for (const assign of [ringAssign, declAssign]) {
      const trial = layoutOf(assign)
      const sc = scoreLayout(boxesOf(trial), relations, routeOpts)
      // 重叠比交叉更难读（压线完全分不清哪条线是哪条），所以重叠的权重给得更高
      const cost = sc.len + 3 * sc.overlap + 120 * sc.cross
      if (cost < bestCost) {
        bestCost = cost
        pos = trial
      }
    }
  }

  const routed = routeSpread(boxesOf(pos), relations)

  const placer = makeLabelPlacer(
    entities.map((ent) => {
      const p = pos.get(ent.id)!
      return { x: p.x, y: p.y, w: p.w, h: p.h }
    }),
  )

  const paths: Primitive[] = []
  const labels: Primitive[] = []
  for (const rd of routed) {
    const rel = relations.find((r) => r.id === rd.id)
    paths.push(path(rd.points, 1.4))
    // 基数标注也走放置器：寻线引擎在"候选点全被表框挡住"时会兜底把标注落回表内
    // （实测「1」压住 admin_id/username 两行文字），这里用同一条折线上的锚点把它挪出去。
    if (rel?.srcCard && rd.srcCardAt) {
      const at = placer.place(rd.srcCardAt.x, rd.srcCardAt.y, sourceLabel(rel), 13, labelAltPoints(rd.points))
      labels.push(erText(at.x, at.y, sourceLabel(rel), 13))
    }
    if (rel?.tgtCard && rd.tgtCardAt) {
      const at = placer.place(rd.tgtCardAt.x, rd.tgtCardAt.y, targetLabel(rel), 13, labelAltPoints(rd.points))
      labels.push(erText(at.x, at.y, targetLabel(rel), 13))
    }
    if (rel?.label) {
      const mid = midOfPolyline(rd.points)
      const at = placer.place(mid[0], mid[1] - 10, rel.label, 12, labelAltPoints(rd.points))
      labels.push(erText(at.x, at.y, rel.label, 12))
    }
  }

  const boxes: Primitive[] = []
  for (const ent of entities) {
    const p = pos.get(ent.id)!
    const fields = fieldsOf(ent)
    boxes.push(rectangle(p.x, p.y, p.w, p.h, { nodeId: ent.id }))
    boxes.push(rectangle(p.x, p.y, p.w, HEAD, { fill: '#f0f0f0', weight: 1 }))
    boxes.push(textBox(p.cx, p.y + HEAD / 2 + 5, labelOf(ent), ER_ENTITY_FONT, { bold: true }))
    fields.forEach((f, i) => {
      const ty = p.y + HEAD + i * ROW + ROW / 2 + 4
      const rowTop = p.y + HEAD + i * ROW
      if (i > 0) {
        boxes.push({ ...path([[p.x, rowTop], [p.x + p.w, rowTop]], 1), decorative: true })
      }
      // 主键行浅色底纹，一眼能认出主键
      if (f.pk) {
        boxes.push(rectangle(p.x + 1, rowTop + 1, p.w - 2, ROW - 1, { fill: '#f7f7f7', decorative: true }))
      }
      const name = `${f.name}${f.type ? ': ' + f.type : ''}`
      const mark = [f.pk ? 'PK' : '', f.fk ? 'FK' : ''].filter(Boolean).join(' ')
      boxes.push(textBox(p.x + 8, ty, name, 12, { anchor: 'start', underline: f.pk }))
      if (mark) {
        boxes.push(textBox(p.x + p.w - 8, ty, mark, 10, { anchor: 'end', fill: '#888' }))
      }
    })
  }
  const frames = erGroupFrames(entities, pos, heightOf)

  const bb = bounds([
    ...Array.from(pos.values()).map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })),
    ...routed.flatMap((rd) => rd.points.map((pt) => ({ x: pt[0], y: pt[1], w: 0, h: 0 }))),
  ])
  const pad = 40
  return scene([...frames, ...paths, ...labels, ...boxes], bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2)
}

/** Share relative rows and columns across automatic views. Each notation sizes
 * its own boxes and routes against their final dimensions. Never move a draft
 * with manual coordinates. Keep synchronous placement bounded on the UI thread. */
function topologyGrid(nodes: DNode[], edges: Edge[], notation: ERNotation) {
  const entities = nodes.filter(n => n.type === 'erEntity')
  if (entities.length < 3 || entities.length > 120 || entities.some(({ data }) =>
    data.group || data.x != null || data.y != null || data.row != null || data.col != null)) return nodes
  const diamonds = nodes.filter(n => n.type === 'erDiamond')
  const { relations } = collectERRelations(diamonds.map(n => ({ id: n.id, label: n.data.label })), edges)
  const widths = new Map(entities.map(n => [n.id, estimateEntityWidth(n.data.label, n.data.fontSize)]))
  const cells = entities.length <= 16 && gridCandidates(widths, relations, 56, false).next().value
  const points = new Map<string, { x: number; y: number }>()
  if (cells) {
    for (const [id, b] of cells.boxes) points.set(id, { x: b.x + b.w / 2, y: b.y + b.h / 2 })
  } else {
    // Non-tree field views still need radial space when grid search fails.
    if (notation === 'attribute' && relations.length !== entities.length - 1) return nodes
    const compact = compactChenLayout({ nodes, edges })
    if (!compact) return nodes
    for (const { id, data } of compact.nodes) {
      const w = widths.get(id)
      if (w) points.set(id, { x: data.x! + w / 2, y: data.y! })
    }
  }
  const axis = (key: 'x' | 'y') => [...new Set([...points.values()].map(p => p[key]))].sort((a, b) => a - b)
  const cols = axis('x'), rows = axis('y')
  return [...nodes].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(n => {
    const p = points.get(n.id)
    return p ? { ...n, data: { ...n.data, col: cols.indexOf(p.x), row: rows.indexOf(p.y) } } : n
  })
}

/**
 * ER 图入口：按表示法分派。
 * · chen      陈氏表示法：实体 + 菱形联系 + 基数（原有实现）
 * · entity    只有实体连接：实体之间直接连线，不画菱形
 * · attribute 实体 + 字段环绕：字段画成实体周围的椭圆（陈氏属性图风格）
 * · table     表格型：每个实体是一张表（标题 + 字段行），表间直连
 */
export function erScene({ nodes, edges }: DiagramConfig, notation: ERNotation) {
  if (notation !== 'chen') nodes = topologyGrid(nodes, edges, notation)
  switch (notation) {
    case 'entity':
      return layoutDirect(nodes, edges)
    case 'attribute':
      return layoutAttribute(nodes, edges)
    case 'table':
      return layoutTable(nodes, edges)
    default: {
      // Direct SVG and document callers may not have gone through the browser/API layout stage.
      const placed = compactChenLayout({ nodes, edges })
      return placed ? layoutChen(placed.nodes, placed.edges) : layoutChen(nodes, edges)
    }
  }
}
