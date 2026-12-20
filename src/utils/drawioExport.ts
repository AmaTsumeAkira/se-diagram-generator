import { ACTOR_HAND_Y, groupBox, groupLayout, getUseCasePath, type GroupType } from './groupLayout'
import { flowScene, type FlowBox } from './flowSvg'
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

// Draw.io 的原生 umlActor 将手臂画在全高的 1/3，调整高度使手与画布同高。
const DRAWIO_ARM = 1 / 3

function groupDrawio(type: GroupType, nodes: DNode[], edges: Edge[]) {
  const graph = groupLayout(type, { nodes, edges })
  const ids = new Map(graph.nodes.map((n, i) => [n.id, String(i + 2)]))
  const boxes = new Map(graph.nodes.map(n => [n.id, groupBox(n)]))
  const cells = graph.nodes.map(n => {
    const { x, y, w, h } = boxes.get(n.id)!
    const actor = n.type === 'actor'
    const style = actor ? UML_ACTOR : n.type === 'rectangle' ? RECT : ELLIPSE
    return rect(ids.get(n.id)!, x, y, w, actor ? ACTOR_HAND_Y / DRAWIO_ARM : h, n.data.label, style + fontStyle(n.data))
  })
  for (const link of graph.edges) {
    const id = String(cells.length + 2), src = ids.get(link.source)!, tgt = ids.get(link.target)!
    if (type === 'entity') {
      cells.push(edge(id, src, tgt, LINE))
      continue
    }
    const style = ARROW + `exitX=1;exitY=${DRAWIO_ARM};exitPerimeter=0;entryX=0;entryY=0.5;entryPerimeter=0;`
    const points = getUseCasePath(boxes.get(link.source)!, boxes.get(link.target)!)
    const bends = points.slice(1, -1).map(p => `<mxPoint x="${p.x}" y="${p.y}"/>`).join('')
    cells.push(`<mxCell id="${id}" style="${style}" edge="1" parent="1" source="${src}" target="${tgt}">` +
      `<mxGeometry relative="1" as="geometry"><Array as="points">${bends}</Array></mxGeometry></mxCell>`)
  }
  return wrap(type === 'usecase' ? '用例图' : '实体属性图', cells.join('\n'))
}

export function useCaseDrawio(nodes: DNode[], edges: Edge[]): string {
  return groupDrawio('usecase', nodes, edges)
}

export const useCaseDrawioLegacy = useCaseDrawio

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
  if (nodes.some(n=>n.data.views?.main)) return groupDrawio('entity',nodes,edges)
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
  const manual=nodes.some(n=>n.data.views?.main)?flowScene(nodes,edges,true).placed:undefined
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
    const at = manual?.get(node.id)
    const size = at ?? sizeOf(node.type, node.data.label || '')
    // 每层整体居中；层内节点在格子里居中（圆心/菱形中心对齐）
    const x = at?.x ?? startX + (totalW - row.length * cellW) / 2 + col * cellW + (cellW - size.w) / 2
    const y = at?.y ?? startY + r * rowPitch + (rowPitch - size.h) / 2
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

const flowStyles = {
  start: 'shape=terminator', end: 'shape=terminator', process: 'rounded=0', decision: 'rhombus',
  inputOutput: 'shape=parallelogram;perimeter=parallelogramPerimeter;fixedSize=0;size=0.14',
  document: 'shape=document', subprocess: 'shape=process;fixedSize=0;size=0.09', connector: 'ellipse',
}

export function flowchartDrawio(nodes: DNode[], edges: Edge[]): string {
  const { placed, paths, bounds } = flowScene(nodes, edges)
  const ids = new Map<string, string>()
  let next = 2
  const cells: string[] = []
  for (const box of placed.values()) {
    const id = String(next++)
    ids.set(box.node.id, id)
    const style = flowStyles[box.symbol] + ';whiteSpace=wrap;html=0;align=center;verticalAlign=middle;fillColor=#ffffff;strokeColor=#000000;' + fontStyle(box.node.data)
    cells.push(rect(id, box.x - bounds.x, box.y - bounds.y, box.w, box.h, box.node.data.label, style))
  }
  const anchor = (prefix: 'entry' | 'exit', box: FlowBox, [x,y]: number[]) =>
    `${prefix}X=${(x - box.x) / box.w};${prefix}Y=${(y - box.y) / box.h};${prefix}Perimeter=0;`
  for (const { edge, points, caption } of paths) {
    const anchors = anchor('exit', placed.get(edge.source)!, points[0]) +
      anchor('entry', placed.get(edge.target)!, points.at(-1)!)
    const turns = points.slice(1, -1).map(([x,y]) => `<mxPoint x="${x - bounds.x}" y="${y - bounds.y}"/>`).join('')
    cells.push(
      `<mxCell id="${next++}" value="${esc(caption?.text ?? '')}" style="edgeStyle=none;rounded=0;html=0;endArrow=block;startArrow=none;${anchors}strokeColor=#000000;" edge="1" parent="1" source="${ids.get(edge.source)}" target="${ids.get(edge.target)}">` +
      `<mxGeometry relative="1" as="geometry"><Array as="points">${turns}</Array></mxGeometry></mxCell>`,
    )
  }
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
