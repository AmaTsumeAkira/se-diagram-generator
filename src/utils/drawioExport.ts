import { classLayout } from './classLayout'
import { erScene } from './erScene'
import { buildExportGroups, unlinkedEllipses } from './exportGroups'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData, ERNotation } from '../types/diagram'
import { deploymentLayout, layoutTreeStructure, rankOfFlow } from './layout'
import { structureBox, textWidth, fontFamily, fontSize } from './diagramGeometry'
import { esc } from './svgCommon'

type DNode = Node<DiagramNodeData>

// ====== Drawio XML helpers ======

function fontStyle(data?: DiagramNodeData): string { return `fontFamily=${esc(fontFamily(data))};fontSize=${fontSize(data)};` }
const RECT = 'whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;'
const ELLIPSE = 'ellipse;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;'
const TREE_EDGE = 'edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=8;html=1;strokeColor=#000000;startArrow=none;endArrow=none;exitX=0.5;exitY=1;exitDx=0;exitDy=0;entryX=0.5;entryY=0;entryDx=0;entryDy=0;'
const LINE = 'html=1;strokeColor=#000000;startArrow=none;endArrow=none;'
const ARROW = 'endArrow=block;html=1;strokeColor=#000000;'
const ARROW_DASHED = 'endArrow=open;html=1;strokeColor=#000000;dashed=1;'   // 返回消息：虚线 + 开放箭头
const ARROW_OPEN = 'endArrow=open;html=1;strokeColor=#000000;'   // 异步消息：开放箭头
const UML_ACTOR = 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;fillColor=none;strokeColor=#000000;'
const UML_DB = 'shape=cylinder3;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;size=12;'

/**
 * 取边的显示文字。
 * 项目里有两种约定：类图把关系名放在 data.label，活动/部署/时序图放在顶层 label。
 * 两边都读，避免"生产者改了位置、消费者读不到"导致标注静默丢失。
 */
function edgeLabel(e: Edge): string {
  const top = (e as { label?: string }).label
  const inData = (e.data as { label?: string } | undefined)?.label
  return top || inData || ''
}

function rect(id: string, x: number, y: number, w: number, h: number, label: string, st = RECT) {
  return `<mxCell id="${id}" value="${esc(label)}" style="${st}" vertex="1" parent="1"><mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" as="geometry"/></mxCell>`
}

function edge(id: string, src: string, tgt: string, st = LINE) {
  return `<mxCell id="${id}" style="${st}" edge="1" parent="1" source="${src}" target="${tgt}"><mxGeometry relative="1" as="geometry"/></mxCell>`
}

function anchoredEdge(id: string, src: string, tgt: string, st: string, exitX: number, exitY: number, entryX: number, entryY: number) {
  const style = `${st}exitX=${exitX};exitY=${exitY};exitDx=0;exitDy=0;entryX=${entryX};entryY=${entryY};entryDx=0;entryDy=0;`
  return edge(id, src, tgt, style)
}

/**
 * 按"源/目标相对方位"决定出边点与入边点，并走正交折线。
 * 默认的直线走法会斜穿中间的类框，连线标签也常被框压住。
 */
function orientedEdgeStyle(
  src: { x: number; y: number; w: number; h: number },
  tgt: { x: number; y: number; w: number; h: number },
): string {
  const scx = src.x + src.w / 2
  const scy = src.y + src.h / 2
  const tcx = tgt.x + tgt.w / 2
  const tcy = tgt.y + tgt.h / 2
  const dx = tcx - scx
  const dy = tcy - scy
  let ex = 0.5
  let ey = 0.5
  let nx = 0.5
  let ny = 0.5
  if (Math.abs(dy) >= Math.abs(dx)) {
    if (dy > 0) {
      ey = 1
      ny = 0
    } else {
      ey = 0
      ny = 1
    }
  } else if (dx > 0) {
    ex = 1
    nx = 0
  } else {
    ex = 0
    nx = 1
  }
  return `edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeColor=#000000;exitX=${ex};exitY=${ey};exitDx=0;exitDy=0;entryX=${nx};entryY=${ny};entryDx=0;entryDy=0;`
}

function wrap(name: string, cells: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="se-diagram-generator" modified="2026-01-01T00:00:00.000Z" agent="SE Diagram Generator" version="21.0.0">
  <diagram name="${esc(name)}" id="d1">
    <mxGraphModel dx="0" dy="0" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1400" pageHeight="1000" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        ${cells}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`
}

// ====== Use Case ======

export function useCaseDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const cells: string[] = []
  const all = buildExportGroups('usecase', nodes, edges)
  const groupList = all.flatMap(g => g.owner ? [{ actor: g.owner, useCases: g.children }] : [])
  const cols = Math.max(1, Math.ceil(Math.sqrt(groupList.length)))
  const rows: { actor: DNode; useCases: DNode[] }[][] = []
  for (let i = 0; i < groupList.length; i += cols) rows.push(groupList.slice(i, i + cols))

  const actorOff = 40
  const ucOff = 280
  const cellW = 380
  const ucSpacing = 48
  const ucMinH = 30
  const rowGap = 50
  const actorW = 55
  const actorH = 102
  const actorArmY = 40 / actorH

  const rowHeights = rows.map((row) => {
    const maxUc = Math.max(...row.map((g) => g.useCases.length), 1)
    return (maxUc - 1) * ucSpacing + ucMinH + rowGap
  })

  let y = 110
  rows.forEach((row, ri) => {
    const rowH = rowHeights[ri]
    const blockH = rowH - rowGap

    row.forEach((g, ci) => {
      const bx = ci * cellW
      const totalH = (g.useCases.length - 1) * ucSpacing
      const ay = y + blockH / 2 - 70
      const sy = y + blockH / 2 - totalH / 2
      const ux = bx + ucOff

      const aid = nid()
      cells.push(rect(aid, bx + actorOff, ay, actorW, actorH, g.actor.data.label || '', UML_ACTOR + fontStyle(g.actor.data)))

      const maxW = g.useCases.reduce((m, uc) => {
        return Math.max(m, textWidth(String(uc.data.label || ''), fontSize(uc.data)))
      }, 0)
      const rx = Math.max(55, Math.ceil(maxW / 2) + 18)

      g.useCases.forEach((uc, ui) => {
        const ry = (uc.data.ry as number) ?? 15
        const uid = nid()
        cells.push(rect(uid, ux - rx, sy + ui * ucSpacing - ry, rx * 2, ry * 2, uc.data.label || '', ELLIPSE + fontStyle(uc.data)))
        cells.push(anchoredEdge(nid(), aid, uid, ARROW, 1, actorArmY, 0, 0.5))
      })
    })

    y += rowH
  })

  const maxRadius = Math.max(55, ...nodes.filter(n => n.type === 'usecase').map(n => Math.ceil(textWidth(n.data.label, fontSize(n.data)) / 2) + 18))
  for (const { node, cx, cy, rx, ry } of unlinkedEllipses(all, y, maxRadius, 15)) {
    cells.push(rect(nid(), cx - rx, cy - ry, rx * 2, ry * 2, node.data.label, ELLIPSE + fontStyle(node.data)))
  }
  return wrap('用例图', cells.join('\n'))
}

export function useCaseDrawioLegacy(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const idMap = new Map<string, string>()
  const cells: string[] = []
  const groups = new Map<string, { actor: DNode; useCases: DNode[] }>()
  nodes.filter((n) => n.type === 'actor').forEach((a) => {
    const ucIds = new Set(edges.filter((e) => e.source === a.id).map((e) => e.target))
    groups.set(a.id, { actor: a, useCases: nodes.filter((n) => n.type === 'usecase' && ucIds.has(n.id)) })
  })

  const cols = Math.ceil(Math.sqrt(groups.size))
  const cw = 380; const sp = 48
  let gi = 0
  groups.forEach((g) => {
    const ci = gi % cols; const ri = Math.floor(gi / cols)
    const bx = ci * cw; const by = ri * 360
    const ay = by + 120
    const bh = (g.useCases.length - 1) * sp + 30
    const sy = by + 140 - bh / 2
    const ux = bx + 280
    const maxW = g.useCases.reduce((m, uc) => {
      let w = 0; for (const ch of (uc.data.label || '')) w += ch.charCodeAt(0) > 127 ? 14 : 8
      return Math.max(m, w)
    }, 0)
    const rx = Math.max(55, Math.ceil(maxW / 2) + 18)

    // 火柴人用矩形 + 无填充模拟
    const aid = nid(); idMap.set(g.actor.id, aid)
    cells.push(rect(aid, bx + 15, ay, 55, 100, g.actor.data.label || '', RECT + 'fillColor=none;verticalAlign=bottom;verticalLabelPosition=bottom;'))

    g.useCases.forEach((uc, ui) => {
      const uid = nid(); idMap.set(uc.id, uid)
      cells.push(rect(uid, ux - rx, sy + ui * sp - 15, rx * 2, 30, uc.data.label || '', ELLIPSE))
      cells.push(edge(nid(), aid, uid, ARROW))
    })
    gi++
  })

  return wrap('用例图', cells.join('\n'))
}

// ====== Structure (drawio原生正交路由) ======

export function structureDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const { nodes: ln } = layoutTreeStructure(nodes, edges)
  const idMap = new Map<string, string>()
  const cells: string[] = []

  ln.forEach((n) => {
    const did = nid(); idMap.set(n.id, did)
    const x = n.position.x; const y = n.position.y
    const vert = n.data.vertical as boolean
    const ffStyle = fontStyle(n.data)
    // 方框尺寸与屏幕上的 SVG 共用同一套规则（此前这里写死 80，长标签的框会比屏幕小一圈）
    const { w, h } = structureBox(n)

    if (vert) {
      cells.push(`<mxCell id="${did}" value="&lt;font style=&quot;writing-mode: vertical-rl;&quot;&gt;${esc(n.data.label || '')}&lt;/font&gt;" style="whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;${ffStyle}" vertex="1" parent="1"><mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" as="geometry"/></mxCell>`)
    } else {
      cells.push(rect(did, x, y, w, h, n.data.label || '', RECT + ffStyle))
    }
  })

  // 强制底部中心出、顶部中心入的正交路由
  edges.forEach((e) => {
    const sid = idMap.get(e.source); const tid = idMap.get(e.target)
    if (sid && tid) cells.push(edge(nid(), sid, tid, TREE_EDGE))
  })

  return wrap('功能结构图', cells.join('\n'))
}

// ====== Entity ======

export function entityDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const cells: string[] = []
  const all = buildExportGroups('entity', nodes, edges)
  const entities = all.flatMap(g => g.owner ? [{ ent: g.owner, attrs: g.children }] : [])
  const cols = Math.max(1, Math.ceil(Math.sqrt(entities.length)))
  const cw = 400; const ch = 400; const co = 220
  let bottom = 0

  entities.forEach(({ ent, attrs }, ei) => {
    const ci = ei % cols; const ri = Math.floor(ei / cols)
    const bx = ci * cw; const by = ri * ch
    const cx = bx + 200; const cy = by + co
    const n = attrs.length
    const a = 100 + n * 10; const b = Math.round(a * 0.55)
    bottom = Math.max(bottom, by + ch, cy + b + 18)

    const eid = nid()
    cells.push(rect(eid, cx - 45, cy - 18, 90, 36, ent.data.label || '', RECT + fontStyle(ent.data)))

    attrs.forEach((attr, ai) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * ai) / n
      const ax = cx + a * Math.cos(angle); const ay = cy + b * Math.sin(angle)
      const aid = nid()
      cells.push(rect(aid, ax - 45, ay - 18, 90, 36, attr.data.label || '', ELLIPSE + fontStyle(attr.data)))
      cells.push(edge(nid(), eid, aid, LINE))
    })
  })

  const maxRx = Math.max(45, ...nodes.filter(n => n.type === 'ellipse').map(n => Math.ceil(textWidth(n.data.label, fontSize(n.data)) / 2) + 14))
  for (const { node, cx, cy, rx, ry } of unlinkedEllipses(all, bottom, maxRx, 18)) {
    cells.push(rect(nid(), cx - rx, cy - ry, rx * 2, ry * 2, node.data.label, ELLIPSE + fontStyle(node.data)))
  }
  return wrap('实体属性图', cells.join('\n'))
}

// ====== Sequence ======

export function sequenceDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const idMap = new Map<string, string>()
  const cells: string[] = []
  const participants = nodes.filter(n => n.type === 'participant')
  const spacing = 200
  const startX = 100
  const startY = 50

  // 列中心：与旧的参与者几何保持一致（左边缘 + 60）
  const colCenter = (i: number) => startX + i * spacing + 60
  // 参与者按角色/系统/数据库用不同图形（编辑器可以切换类型，此前一律画成矩形）
  const boxOf = (t?: string) =>
    t === 'actor'
      ? { w: 56, h: 76, style: UML_ACTOR, below: true }
      : t === 'database'
        ? { w: 120, h: 60, style: UML_DB, below: false }
        : { w: 120, h: 50, style: RECT, below: false }

  participants.forEach((p, i) => {
    const pid = nid()
    idMap.set(p.id, pid)
    const box = boxOf(p.data.participantType as string | undefined)
    const cx = colCenter(i)
    const style = box.below
      ? `${box.style}verticalLabelPosition=bottom;verticalAlign=top;html=1;`
      : `${box.style}verticalAlign=middle;`
    cells.push(
      `<mxCell id="${pid}" value="${esc(p.data.label || '')}" style="${style}" vertex="1" parent="1">` +
      `<mxGeometry x="${Math.round(cx - box.w / 2)}" y="${startY}" width="${box.w}" height="${box.h}" as="geometry"/></mxCell>`,
    )

    // 生命线：从图形底部往下
    const lifelineId = nid()
    const top = startY + box.h
    const bottom = startY + 130 + edges.length * 60
    cells.push(`<mxCell id="${lifelineId}" value="" style="endArrow=none;dashed=1;html=1;strokeColor=#000000;strokeWidth=1;" edge="1" parent="1">
      <mxGeometry relative="1" as="geometry">
        <mxPoint x="${cx}" y="${top}" as="sourcePoint" />
        <mxPoint x="${cx}" y="${bottom}" as="targetPoint" />
      </mxGeometry>
    </mxCell>`)
  })

  // 消息：同步=实心箭头，异步=开放箭头，返回=虚线（此前异步与同步画法相同）
  edges.forEach((msg, i) => {
    const srcIdx = participants.findIndex(p => p.id === msg.source)
    const tgtIdx = participants.findIndex(p => p.id === msg.target)
    if (srcIdx < 0 || tgtIdx < 0) return

    const msgId = nid()
    const msgData = (msg.data || {}) as { messageType?: string }
    const msgType = msgData.messageType || 'sync'
    const arrowStyle = msgType === 'return' ? ARROW_DASHED : msgType === 'async' ? ARROW_OPEN : ARROW
    const y = startY + 130 + i * 60
    const self = srcIdx === tgtIdx
    const bendX = colCenter(srcIdx) + 54

    cells.push(`<mxCell id="${msgId}" value="${esc(edgeLabel(msg))}" style="${arrowStyle}" edge="1" parent="1">
      <mxGeometry relative="1" as="geometry">
        <mxPoint x="${colCenter(srcIdx)}" y="${y}" as="sourcePoint" />
        <mxPoint x="${colCenter(tgtIdx)}" y="${self ? y + 26 : y}" as="targetPoint" />
        ${self ? `<Array as="points"><mxPoint x="${bendX}" y="${y}"/><mxPoint x="${bendX}" y="${y+26}"/></Array>` : ''}
      </mxGeometry>
    </mxCell>`)
  })

  return wrap('时序图', cells.join('\n'))
}

// ====== Class ======

export function classDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const idMap = new Map<string, string>()
  const cells: string[] = []
  const geo = classLayout(nodes, edges)
  const byId = new Map(geo.map(g => [g.node.id, g]))
  geo.forEach((g) => {
    const cid = nid()
    idMap.set(g.node.id, cid)
    const { x, y, w, h, headerH, attrH, methodH, attrs, methods, stereotype } = g
    const name = esc(g.node.data.label || '')
    const labelValue = stereotype ? `«${esc(stereotype)}»&#10;${name}` : name
    const title = `swimlane;fontStyle=${g.node.data.isAbstract ? 2 : 0};align=center;startSize=${headerH};html=0;fillColor=#ffffff;strokeColor=#000000;`
    cells.push(`<mxCell id="${cid}" value="${labelValue}" style="${title}" vertex="1" parent="1">
      <mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry" />
    </mxCell>`)

    const ATTR_STYLE = 'text;align=left;verticalAlign=top;spacingLeft=4;spacingRight=4;overflow=hidden;rotatable=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;html=0;fillColor=#ffffff;strokeColor=#000000;'
    const attrId = nid()
    cells.push(`<mxCell id="${attrId}" value="${attrs.map(esc).join('&#10;')}" style="${ATTR_STYLE}" vertex="1" parent="${cid}">
      <mxGeometry y="${headerH}" width="${w}" height="${attrH}" as="geometry" />
    </mxCell>`)

    const methodId = nid()
    cells.push(`<mxCell id="${methodId}" value="${methods.map(esc).join('&#10;')}" style="${ATTR_STYLE}" vertex="1" parent="${cid}">
      <mxGeometry y="${headerH + attrH}" width="${w}" height="${methodH}" as="geometry" />
    </mxCell>`)
  })

  // 关系
  edges.forEach((edge) => {
    const srcId = idMap.get(edge.source)
    const tgtId = idMap.get(edge.target)
    if (!srcId || !tgtId) return

    const relType = edge.data?.relationType || 'association'
    let style = 'html=0;strokeColor=#000000;'

    switch (relType) {
      case 'inheritance':
        style += 'endArrow=block;endFill=0;'
        break
      case 'implementation':
        style += 'endArrow=block;endFill=0;dashed=1;'
        break
      case 'dependency':
        style += 'endArrow=open;endFill=0;dashed=1;'
        break
      case 'aggregation':
        style += 'endArrow=none;startArrow=diamond;startFill=0;'
        break
      case 'composition':
        style += 'endArrow=none;startArrow=diamond;startFill=1;'
        break
      default:
        style += 'endArrow=open;endFill=0;'
    }

    const srcGeo = byId.get(edge.source)!
    const tgtGeo = byId.get(edge.target)!
    const geom = edge.source === edge.target
      ? 'loopStyle=orthogonalLoopStyle;orthogonalLoop=1;jettySize=44;'
      : orientedEdgeStyle(srcGeo, tgtGeo)

    const edgeId = nid()
    cells.push(`<mxCell id="${edgeId}" value="${esc(edgeLabel(edge))}" style="${geom}${style}" edge="1" parent="1" source="${srcId}" target="${tgtId}">
      <mxGeometry relative="1" as="geometry" />
    </mxCell>`)
    const endpoint = (value: unknown, x: number) => {
      if (!value) return
      cells.push(`<mxCell id="${nid()}" value="${esc(String(value))}" style="edgeLabel;html=0;align=center;verticalAlign=middle;resizable=0;points=[];" vertex="1" connectable="0" parent="${edgeId}">
        <mxGeometry x="${x}" y="12" relative="1" as="geometry" />
      </mxCell>`)
    }
    endpoint(edge.data?.sourceMultiplicity, -0.72)
    endpoint(edge.data?.targetMultiplicity, 0.72)
  })

  return wrap('类图', cells.join('\n'))
}

// ====== Activity ======

export function activityDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const idMap = new Map<string, string>()
  const cells: string[] = []
  const startX = 100
  const startY = 60
  // 活动图是"从上往下读"的流程图：先沿流程方向分层（从 start 出发 BFS），同层横向居中排列。
  // （原实现用 sqrt 网格，流程顺序会被打乱。）
  const rank = rankOfFlow(nodes, edges)
  const nodeGeom = new Map<string, { x: number; y: number; w: number; h: number }>()

  const byRank = new Map<number, string[]>()
  nodes.forEach((n) => {
    const r = rank.get(n.id) ?? 0
    const list = byRank.get(r)
    if (list) list.push(n.id)
    else byRank.set(r, [n.id])
  })
  const sizeOf = (t?: string, label = '') => {
    if (t === 'start' || t === 'end') return { w: 30, h: 30 }
    if (t === 'fork' || t === 'join') return { w: 120, h: 10 }
    if (t === 'decision') {
      // 菱形要能装下判断文字（原来固定 80×80，"设施是否在保修期"会溢出菱形）
      const tw = textWidth(label, 11)
      // 菱形内接矩形的宽只有 w/2，所以 w 至少要 2×文字宽
      const w = Math.max(96, Math.round(tw * 2) + 20)
      return { w, h: Math.max(64, Math.round(w * 0.62)) }
    }
    return { w: 150, h: 50 }
  }
  const cellW = 200
  const rowPitch = 130
  const maxCols = Math.max(1, ...[...byRank.values()].map((v) => v.length))
  const totalW = maxCols * cellW

  nodes.forEach((node) => {
    const nid2 = nid()
    idMap.set(node.id, nid2)
    const r = rank.get(node.id) ?? 0
    const row = byRank.get(r) || [node.id]
    const col = row.indexOf(node.id)
    const size = sizeOf(node.type, node.data.label || '')
    // 每层整体居中；层内节点在格子里居中（圆心/菱形中心对齐）
    const x = startX + (totalW - row.length * cellW) / 2 + col * cellW + (cellW - size.w) / 2
    const y = startY + r * rowPitch + (rowPitch - size.h) / 2
    nodeGeom.set(node.id, { x: Math.round(x), y: Math.round(y), w: size.w, h: size.h })

    switch (node.type) {
      case 'fork':
      case 'join':
        cells.push(`<mxCell id="${nid2}" value="" style="fillColor=#000000;strokeColor=#000000;" vertex="1" parent="1">
          <mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${size.w}" height="${size.h}" as="geometry" />
        </mxCell>`)
        break
      case 'start':
        cells.push(`<mxCell id="${nid2}" value="" style="ellipse;fillColor=#000000;strokeColor=#000000;" vertex="1" parent="1">
          <mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${size.w}" height="${size.h}" as="geometry" />
        </mxCell>`)
        break
      case 'end':
        cells.push(`<mxCell id="${nid2}" value="" style="ellipse;fillColor=#000000;strokeColor=#000000;strokeWidth=2;" vertex="1" parent="1">
          <mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${size.w}" height="${size.h}" as="geometry" />
        </mxCell>`)
        break
      case 'decision':
        cells.push(`<mxCell id="${nid2}" value="${esc(node.data.label)}" style="rhombus;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;" vertex="1" parent="1">
          <mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${size.w}" height="${size.h}" as="geometry" />
        </mxCell>`)
        break
      default:
        cells.push(`<mxCell id="${nid2}" value="${esc(node.data.label)}" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;arcSize=20;" vertex="1" parent="1">
          <mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${size.w}" height="${size.h}" as="geometry" />
        </mxCell>`)
    }
  })

  // 流
  edges.forEach((edge) => {
    const srcId = idMap.get(edge.source)
    const tgtId = idMap.get(edge.target)
    if (!srcId || !tgtId) return

    const edgeId = nid()
    const guard = (edge.data as { guard?: string } | undefined)?.guard
    const guardText = guard ? `[${guard}]` : edgeLabel(edge)
    const sp = nodeGeom.get(edge.source)
    const tp = nodeGeom.get(edge.target)
    const geom = sp && tp ? orientedEdgeStyle(sp, tp) : ''
    cells.push(`<mxCell id="${edgeId}" value="${esc(guardText)}" style="${geom}${ARROW}" edge="1" parent="1" source="${srcId}" target="${tgtId}">
      <mxGeometry relative="1" as="geometry" />
    </mxCell>`)
  })

  return wrap('活动图', cells.join('\n'))
}

// ====== Deployment ======

export function deploymentDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const idMap = new Map<string, string>()
  const cells: string[] = []
  const layout = deploymentLayout(nodes, edges)
  const styleOf = (t?: string) => {
    switch (t) {
      case 'database':
        return { prefix: '', style: 'shape=cylinder3;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;size=12;' }
      case 'artifact':
        return { prefix: '\u00abartifact\u00bb', style: 'shape=note;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;size=14;' }
      case 'component':
        return { prefix: '\u00abcomponent\u00bb', style: RECT }
      case 'node':
        return { prefix: '\u00abdevice\u00bb', style: RECT }
      default:
        return { prefix: '', style: 'shape=cube;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;size=15;' }
    }
  }

  layout.nodes.forEach(({node, x, y, w, h}) => {
    const id = nid()
    idMap.set(node.id, id)
    const sh = styleOf(node.type)
    const value = [sh.prefix, node.data.label, node.data.technology].filter(Boolean).map(v => esc(esc(String(v)))).join('&lt;br&gt;')
    cells.push(`<mxCell id="${id}" value="${value}" style="${sh.style}" vertex="1" parent="1">
      <mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry" />
    </mxCell>`)
  })

  layout.links.forEach(({edge, points}) => {
    const bends = points.slice(1, -1).map(p => `<mxPoint x="${p.x}" y="${p.y}"/>`).join('')
    const srcId = idMap.get(edge.source)
    const tgtId = idMap.get(edge.target)
    if (!srcId || !tgtId) return

    const edgeId = nid()
    cells.push(`<mxCell id="${edgeId}" value="${esc(edgeLabel(edge))}" style="html=1;strokeColor=#000000;endArrow=block;dashed=1;labelBackgroundColor=#ffffff;" edge="1" parent="1" source="${srcId}" target="${tgtId}">
      <mxGeometry relative="1" as="geometry"><Array as="points">${bends}</Array></mxGeometry>
    </mxCell>`)
  })

  return wrap('部署图', cells.join('\n'))
}

// ====== Flowchart (程序流程图) ======

/** 流程图连线：正交折线 + 实心箭头（起点无箭头），条件文字写在 value 上（不加方括号）。 */
const FLOW_EDGE = 'edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;startArrow=none;'

/**
 * 流程图边的出入锚点：
 *  - 向下走的边：底出、顶入（自顶向下阅读，分支不会互相压线）；
 *  - 回边 / 同层分支：按目标在左还是在右，从最近的侧边出、对侧入。
 */
function flowAnchors(
  src: { x: number; y: number; w: number; h: number },
  tgt: { x: number; y: number; w: number; h: number },
): string {
  const scx = src.x + src.w / 2
  const scy = src.y + src.h / 2
  const tcx = tgt.x + tgt.w / 2
  const tcy = tgt.y + tgt.h / 2
  const dx = tcx - scx
  const dy = tcy - scy
  if (dy >= 0 && Math.abs(dy) >= Math.abs(dx)) {
    return 'exitX=0.5;exitY=1;exitDx=0;exitDy=0;entryX=0.5;entryY=0;entryDx=0;entryDy=0;'
  }
  if (dx >= 0) {
    return 'exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0;entryY=0.5;entryDx=0;entryDy=0;'
  }
  return 'exitX=0;exitY=0.5;exitDx=0;exitDy=0;entryX=1;entryY=0.5;entryDx=0;entryDy=0;'
}

/**
 * 程序流程图 → draw.io。
 *
 * 符号：start/end = 终止符（胶囊）、process = 直角矩形、decision = 菱形，文字一律居中。
 * 布局：用 rankOfFlow（与活动图共用同一份分层实现）从 start 出发 BFS 定层，
 * 自顶向下逐层排列、层内按实际宽度居中 —— 保证流程自上而下、分支左右分开不重叠。
 * value 一律走 esc()（& < > " '），否则含 "<" 的文字会让整个 mxfile 不是合法 XML。
 */
export function flowchartDrawio(nodes: DNode[], edges: Edge[]): string {
  let cellId = 2
  const nid = () => String(cellId++)
  const idMap = new Map<string, string>()
  const cells: string[] = []
  const startX = 100
  const startY = 60
  const H_GAP = 60
  const V_GAP = 70

  const rank = rankOfFlow(nodes, edges)

  // 尺寸随文字自适应：菱形内接矩形只有一半宽，判断文字要按 2 倍文字宽给
  const sizeOf = (type: string | undefined, label: string, data: DiagramNodeData) => {
    const tw = textWidth(label, fontSize(data))
    switch (type) {
      case 'start':
      case 'end':
        return { w: Math.max(100, Math.round(tw) + 44), h: 40 }
      case 'decision': {
        const w = Math.max(120, Math.round(tw * 2) + 20)
        return { w, h: Math.max(64, Math.round(w * 0.6)) }
      }
      default:
        return { w: Math.max(120, Math.round(tw) + 40), h: 50 }
    }
  }

  const sizes = new Map<string, { w: number; h: number }>()
  nodes.forEach((n) => sizes.set(n.id, sizeOf(String(n.type || 'process'), String(n.data.label || ''), n.data)))

  const byRank = new Map<number, string[]>()
  nodes.forEach((n) => {
    const r = rank.get(n.id) ?? 0
    const list = byRank.get(r)
    if (list) list.push(n.id)
    else byRank.set(r, [n.id])
  })
  const ranks = [...byRank.keys()].sort((a, b) => a - b)

  // 逐层定行高、行宽（层内按节点实际宽度排，不用固定格子，长标签不会互相压住）
  const rowInfo = new Map<number, { y: number; h: number; w: number }>()
  let cursorY = startY
  for (const r of ranks) {
    const ids = byRank.get(r)!
    const h = Math.max(30, ...ids.map((id) => sizes.get(id)!.h))
    const w = ids.reduce((sum, id) => sum + sizes.get(id)!.w, 0) + (ids.length - 1) * H_GAP
    rowInfo.set(r, { y: cursorY, h, w })
    cursorY += h + V_GAP
  }
  const maxRowW = Math.max(1, ...[...rowInfo.values()].map((i) => i.w))

  const geom = new Map<string, { x: number; y: number; w: number; h: number }>()
  for (const r of ranks) {
    const ids = byRank.get(r)!
    const info = rowInfo.get(r)!
    let x = startX + (maxRowW - info.w) / 2
    ids.forEach((id) => {
      const s = sizes.get(id)!
      geom.set(id, { x: Math.round(x), y: Math.round(info.y + (info.h - s.h) / 2), w: s.w, h: s.h })
      x += s.w + H_GAP
    })
  }

  nodes.forEach((node) => {
    const did = nid()
    idMap.set(node.id, did)
    const g = geom.get(node.id)
    if (!g) return
    const label = String(node.data.label || '')
    const type = String(node.type || 'process')
    // 胶囊用 draw.io 终止符图形；矩形用 rounded=0（直角）；判断用菱形
    const shape =
      type === 'start' || type === 'end'
        ? 'shape=terminator;'
        : type === 'decision'
          ? 'rhombus;'
          : 'rounded=0;'
    const style = `${shape}whiteSpace=wrap;html=1;align=center;verticalAlign=middle;fillColor=#ffffff;strokeColor=#000000;${fontStyle(node.data)}`
    cells.push(rect(did, g.x, g.y, g.w, g.h, label, style))
  })

  edges.forEach((e) => {
    const sid = idMap.get(e.source)
    const tid = idMap.get(e.target)
    if (!sid || !tid) return
    const sg = geom.get(e.source)
    const tg = geom.get(e.target)
    const anchors = sg && tg ? flowAnchors(sg, tg) : ''
    // 条件文字：渲染时不要方括号（与屏幕上 FlowchartDiagram 的写法保持一致）
    const condition = (e.data?.label as string) || (e.label as string) || ''
    cells.push(
      `<mxCell id="${nid()}" value="${esc(condition)}" style="${FLOW_EDGE}${anchors}strokeColor=#000000;" edge="1" parent="1" source="${sid}" target="${tid}">` +
        `<mxGeometry relative="1" as="geometry"/></mxCell>`,
    )
  })

  return wrap('程序流程图', cells.join('\n'))
}

// ====== ER Diagram ======

export function erDrawio(nodes: DNode[], edges: Edge[], notation: ERNotation = 'chen'): string {
  const { boxes, paths } = erScene({ nodes, edges }, notation)
  let id = 2
  const cells = paths.map(points => {
    const point = (p: { x: number; y: number }, role = '') =>
      `<mxPoint x="${p.x}" y="${p.y}"${role ? ` as="${role}"` : ''}/>`
    return `<mxCell id="${id++}" edge="1" parent="1" style="${LINE}edgeStyle=none;jumpStyle=arc;jumpSize=6;"><mxGeometry relative="1" as="geometry">${point(points[0], 'sourcePoint')}${point(points.at(-1)!, 'targetPoint')}<Array as="points">${points.slice(1,-1).map(p => point(p)).join('')}</Array></mxGeometry></mxCell>`
  })
  const captions = new Map(boxes.filter(b => b.ownerId).map(b => [b.ownerId, b]))
  for (const b of boxes) {
    if (b.ownerId) continue
    const caption = b.nodeId ? captions.get(b.nodeId) : undefined
    const text = caption ?? b
    const font = `html=0;whiteSpace=nowrap;fontSize=${text.fontSize || 14};fontStyle=${(text.underline ? 4 : 0) + (text.bold ? 1 : 0)};align=center;verticalAlign=middle;`
    const shape = b.kind === 'diamond' ? 'rhombus' : b.kind
    const style = b.kind === 'text' ? `text;${font}`
      : `${shape};fillColor=${b.fill || '#ffffff'};strokeColor=#000000;dashed=${b.dashed ? 1 : 0};${font}`
    cells.push(rect(String(id++), b.x, b.y, b.w, b.h, text.label, style))
  }
  return wrap('总体ER图', cells.join('\n'))
}
