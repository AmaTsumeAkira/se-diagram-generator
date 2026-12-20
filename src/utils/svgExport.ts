import { classLayout } from './classLayout'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData } from '../types/diagram'
import { boundary, center, isPlaced } from './canvasGeometry'
import { orthogonalLinks } from './flowRouting'
import { ACTOR_HEIGHT, groupBox, groupLayout, getUseCasePath, getUseCasePort, type GroupType } from './groupLayout'
import { safeLabel, fontSize, fontFamily, textWidth, bounds, structureBox } from './diagramGeometry'
import { esc, openMarkerDef, markerDef, wrapSvg } from './svgCommon'
import { layoutTreeStructure, deploymentLayout } from './layout'
export { activitySvg, flowchartSvg } from './flowSvg'
export { erSvg } from './erSvg'
export type { ErPlaced } from './erScene'

type DNode = Node<DiagramNodeData>

function groupedSvg(type: GroupType, nodes: DNode[], edges: Edge[]) {
  const graph = groupLayout(type, { nodes, edges })
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  let svg = type === 'usecase' ? markerDef('arrow') : ''
  for (const edge of graph.edges) {
    const owner = byId.get(edge.source)!
    const child = byId.get(edge.target)!
    const a = groupBox(owner), b = groupBox(child)
    if (type === 'usecase') {
      const points = getUseCasePath(a, b)
      const [hand, left] = points
      const arrow = 'stroke="#000" stroke-width="1" marker-end="url(#arrow)"'
      svg += points.length === 2
        ? `<line x1="${hand.x}" y1="${hand.y}" x2="${left.x}" y2="${left.y}" ${arrow}/>`
        : `<polyline points="${points.map(p => p.x + ',' + p.y).join(' ')}" fill="none" ${arrow}/>`
    } else {
      const manual = isPlaced(owner.data.views?.main) || isPlaced(child.data.views?.main)
      const s = manual ? boundary(a, center(b)) : center(a)
      const t = manual ? boundary(b, center(a), true) : center(b)
      svg += `<line x1="${s.x}" y1="${s.y}" x2="${t.x}" y2="${t.y}" stroke="#000" stroke-width="1.2"/>`
    }
  }
  for (const node of graph.nodes) {
    const { x, y } = node.position
    const fs = fontSize(node.data), ff = esc(fontFamily(node.data))
    const label = esc(safeLabel(node.data))
    if (node.type === 'actor') {
      const ax = x, ay = y
      const hand = getUseCasePort(groupBox(node), 'actor')
      svg += `<g stroke="#000" stroke-width="1.5" fill="none"><circle cx="${ax + 27}" cy="${ay + 12}" r="10"/><line x1="${ax + 27}" y1="${ay + 22}" x2="${ax + 27}" y2="${ay + 68}"/><line x1="${hand.x}" y1="${hand.y}" x2="${ax}" y2="${hand.y}"/><line x1="${ax + 27}" y1="${ay + 68}" x2="${ax + 10}" y2="${ay + ACTOR_HEIGHT}"/><line x1="${ax + 27}" y1="${ay + 68}" x2="${ax + 44}" y2="${ay + ACTOR_HEIGHT}"/></g>`
      svg += `<text x="${ax + 27}" y="${ay + 142}" font-family="${ff}" font-size="${fs}" text-anchor="middle" fill="#000">${label}</text>`
    } else if (node.type === 'rectangle') {
      const w = node.data.nodeW!, h = node.data.nodeH!
      svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#000" stroke-width="1.5"/>`
      svg += `<text x="${x + w / 2}" y="${y + h / 2 + fs * 0.35}" font-family="${ff}" font-size="${fs}" text-anchor="middle" fill="#000">${label}</text>`
    } else {
      const rx = node.data.rx!, ry = node.data.ry!
      svg += `<ellipse cx="${x + rx}" cy="${y + ry}" rx="${rx}" ry="${ry}" fill="#fff" stroke="#000" stroke-width="1.2"/>`
      svg += `<text x="${x + rx}" y="${y + ry + fs * 0.35}" font-family="${ff}" font-size="${fs}" text-anchor="middle" fill="#000">${label}</text>`
    }
  }
  const { x, y, w, h } = graph.bounds
  return wrapSvg(svg, x - 20, y - 20, w + 40, h + 40)
}

export function useCaseSvg(nodes: DNode[], edges: Edge[]) {
  return groupedSvg('usecase', nodes, edges)
}

export function entitySvg(nodes: DNode[], edges: Edge[]) {
  return groupedSvg('entity', nodes, edges)
}

// ====== Structure SVG ======

export { structureBox } from './diagramGeometry'

export function structureSvg(nodes: DNode[], edges: Edge[]): string {
  const { nodes: ln } = layoutTreeStructure(nodes, edges)
  const nodeMap = new Map(ln.map((n) => [n.id, n]))
  const shapes = ln.map(n => ({ ...n.position, ...structureBox(n), id:n.id }))
  const routes = nodes.some(n => isPlaced(n.data.views?.main)) ? orthogonalLinks(shapes, edges) : undefined
  let svg = ''

  ln.forEach((n) => {
    const x = n.position.x; const y = n.position.y
    const rawLabel = safeLabel(n.data)
    const label = esc(rawLabel)
    const vert = n.data.vertical as boolean
    const fs = (n.data.fontSize as number) || 14
    const ff = esc(fontFamily(n.data))
    const { w, h } = structureBox(n)

    if (vert) {
      svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#000" stroke-width="1"/>`
      // vertical text char by char
      const chars = [...rawLabel]
      const ls = Math.max(1, fs * 0.15)
      const charH = fs + ls
      const startY = y + (h - chars.length * charH + ls) / 2 + fs * 0.8
      chars.forEach((ch, ci) => {
        svg += `<text x="${x + w / 2}" y="${startY + ci * charH}" font-family="${ff}" font-size="${fs}" text-anchor="middle" fill="#000">${esc(ch)}</text>`
      })
    } else {
      svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#000" stroke-width="1"/>`
      svg += `<text x="${x + w / 2}" y="${y + h / 2 + fs * 0.3}" font-family="${ff}" font-size="${fs}" text-anchor="middle" fill="#000">${label}</text>`
    }
  })

  // step edges —— 竖线一律从父框「底边中点」出发、落在子框「顶边中点」上
  edges.forEach((e) => {
    const src = nodeMap.get(e.source); const tgt = nodeMap.get(e.target)
    if (!src || !tgt) return
    const route = routes?.get(e.id)
    if (route) {
      svg += `<polyline points="${route.points.map(p => p.x + ',' + p.y).join(' ')}" stroke="#000" fill="none"/>`
      return
    }
    const sb = structureBox(src); const tb = structureBox(tgt)
    const sx = src.position.x + sb.w / 2
    const sy = src.position.y + sb.h
    const tx = tgt.position.x + tb.w / 2
    const ty = tgt.position.y
    const oy = (ty - sy) / 2
    svg += `<path d="M ${sx} ${sy} L ${sx} ${sy + oy} L ${tx} ${sy + oy} L ${tx} ${ty}" fill="none" stroke="#000" stroke-width="1"/>`
  })

  const bb = bounds([...shapes,...[...routes?.values() ?? []].flatMap(r => r.points.map(p => ({ ...p,w:1,h:1 })))])
  return wrapSvg(svg, bb.x - 20, bb.y - 20, bb.w + 40, bb.h + 40)
}

// ====== Sequence SVG ======

interface BoxRect {
  cx: number
  cy: number
  x: number
  y: number
  w: number
  h: number
}

/**
 * 把"中心 → 中心"的连线裁剪到两个矩形的边界上。
 *
 * 不裁剪会让箭头落在目标框内部（继承/实现是空心三角，直接被框盖住看不出来），
 * 类图 / 活动图 / 部署图的连接线都会受影响。
 */
function clipToBoxes(a: BoxRect, b: BoxRect): { sx: number; sy: number; tx: number; ty: number } {
  const edgeOf = (r: BoxRect, to: { cx: number; cy: number }) => {
    const dx = to.cx - r.cx
    const dy = to.cy - r.cy
    if (dx === 0 && dy === 0) return { x: r.cx, y: r.cy }
    const tx = dx !== 0 ? r.w / 2 / Math.abs(dx) : Infinity
    const ty = dy !== 0 ? r.h / 2 / Math.abs(dy) : Infinity
    const t = Math.min(tx, ty)
    return { x: r.cx + dx * t, y: r.cy + dy * t }
  }
  const s = edgeOf(a, b)
  const t = edgeOf(b, a)
  return { sx: s.x, sy: s.y, tx: t.x, ty: t.y }
}

export function sequenceSvg(nodes: DNode[], edges: Edge[]): string {
  let svg = ''
  const boxes: { x: number; y: number; w: number; h: number }[] = []
  const participants = nodes.filter(n => n.type === 'participant')
  const spacing = 200
  const startX = 100
  const startY = 50

  const msgTop = startY + 110
  const lifelineBottom = msgTop + edges.length * 60 + 40

  // 参与者：角色画小人、数据库画圆柱（编辑器可切换类型，之前一律画成矩形）
  participants.forEach((p, i) => {
    const cx = startX + i * spacing + 60
    const type = (p.data.participantType as string) || 'system'
    const label = esc(safeLabel(p.data))
    let headH = 50

    if (type === 'actor') {
      headH = 80
      svg += `<circle cx="${cx}" cy="${startY + 12}" r="10" fill="none" stroke="#000" stroke-width="1.5"/>`
      svg += `<line x1="${cx}" y1="${startY + 22}" x2="${cx}" y2="${startY + 46}" stroke="#000" stroke-width="1.5"/>`
      svg += `<line x1="${cx - 14}" y1="${startY + 32}" x2="${cx + 14}" y2="${startY + 32}" stroke="#000" stroke-width="1.5"/>`
      svg += `<line x1="${cx}" y1="${startY + 46}" x2="${cx - 12}" y2="${startY + 62}" stroke="#000" stroke-width="1.5"/>`
      svg += `<line x1="${cx}" y1="${startY + 46}" x2="${cx + 12}" y2="${startY + 62}" stroke="#000" stroke-width="1.5"/>`
      svg += `<text x="${cx}" y="${startY + 76}" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#000">${label}</text>`
    } else if (type === 'database') {
      headH = 64
      svg += `<ellipse cx="${cx}" cy="${startY + 12}" rx="56" ry="12" fill="#fff" stroke="#000" stroke-width="1.5"/>`
      svg += `<line x1="${cx - 56}" y1="${startY + 12}" x2="${cx - 56}" y2="${startY + 52}" stroke="#000" stroke-width="1.5"/>`
      svg += `<line x1="${cx + 56}" y1="${startY + 12}" x2="${cx + 56}" y2="${startY + 52}" stroke="#000" stroke-width="1.5"/>`
      svg += `<path d="M ${cx - 56} ${startY + 52} A 56 12 0 0 0 ${cx + 56} ${startY + 52}" fill="#fff" stroke="#000" stroke-width="1.5"/>`
      svg += `<text x="${cx}" y="${startY + 36}" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#000">${label}</text>`
    } else {
      svg += `<rect x="${cx - 60}" y="${startY}" width="120" height="50" fill="#fff" stroke="#000" stroke-width="1.5"/>`
      svg += `<text x="${cx}" y="${startY + 30}" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#000">${label}</text>`
    }

    // 生命线：从图形底部往下
    svg += `<line x1="${cx}" y1="${startY + headH}" x2="${cx}" y2="${lifelineBottom}" stroke="#000" stroke-width="1" stroke-dasharray="5,5"/>`
    boxes.push({ x: cx - 60, y: startY, w: 120, h: lifelineBottom - startY })
  })

  // 消息：同步=实线+实心箭头，异步=实线+开放箭头，返回=虚线+开放箭头
  edges.forEach((msg, i) => {
    const srcIdx = participants.findIndex(p => p.id === msg.source)
    const tgtIdx = participants.findIndex(p => p.id === msg.target)
    if (srcIdx === -1 || tgtIdx === -1) return

    const srcX = startX + srcIdx * spacing + 60
    const tgtX = startX + tgtIdx * spacing + 60
    const y = msgTop + i * 60

    const msgData = msg.data || {}
    const msgType = msgData.messageType || 'sync'
    const dashAttr = msgType === 'return' ? ' stroke-dasharray="6,3"' : ''
    const marker = msgType === 'sync' ? 'url(#arrow)' : 'url(#open-arrow)'
    if (srcIdx === tgtIdx) {
      svg += `<path d="M ${srcX} ${y} h 54 v 26 h -54" fill="none" stroke="#000" stroke-width="1.5" marker-end="${marker}"${dashAttr}/>`
    } else svg += `<line x1="${srcX}" y1="${y}" x2="${tgtX}" y2="${y}" stroke="#000" stroke-width="1.5" marker-end="${marker}"${dashAttr}/>`

    // 消息文字标签
    const msgLabel = (msg.label as string) || String(msgData.label || '')
    if (msgLabel) {
      const midX = srcIdx === tgtIdx ? srcX + 27 : (srcX + tgtX) / 2
      const width = textWidth(msgLabel, 11)
      boxes.push({ x: midX - width / 2, y: y - 20, w: width, h: 16 })
      svg += `<text x="${midX}" y="${y - 8}" font-family="sans-serif" font-size="11" text-anchor="middle" fill="#333">${esc(msgLabel)}</text>`
    }
  })

  const bb = bounds(boxes)
  const pad = 40
  return wrapSvg(markerDef('arrow') + openMarkerDef('open-arrow') + svg, bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2)
}

// ====== Class SVG ======

export function classSvg(nodes: DNode[], edges: Edge[]): string {
  let svg = ''
  const boxes: { x: number; y: number; w: number; h: number }[] = []
  const nodeBounds = new Map<string, BoxRect>()

  classLayout(nodes, edges).forEach((m) => {
    const { x, y, w: width } = m
    const { attrs, methods, stereotype, attrH, headerH } = m
    const isAbstract = !!m.node.data.isAbstract
    const italic = isAbstract ? ' font-style="italic"' : ''

    svg += `<rect x="${x}" y="${y}" width="${width}" height="${m.h}" fill="#fff" stroke="#000" stroke-width="1.5"/>`
    svg += `<rect x="${x}" y="${y}" width="${width}" height="${headerH}" fill="#f0f0f0" stroke="#000" stroke-width="1"/>`
    if (stereotype) {
      // 构造型（«interface» / «enumeration» …）画在类名上方
      svg += `<text x="${x + width / 2}" y="${y + 14}" font-family="sans-serif" font-size="10" text-anchor="middle" fill="#333">\u00ab${esc(stereotype)}\u00bb</text>`
      svg += `<text x="${x + width / 2}" y="${y + 29}" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#000"${italic}>${esc(safeLabel(m.node.data))}</text>`
    } else {
      svg += `<text x="${x + width / 2}" y="${y + 18}" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#000"${italic}>${esc(safeLabel(m.node.data))}</text>`
    }
    svg += `<line x1="${x}" y1="${y + headerH}" x2="${x + width}" y2="${y + headerH}" stroke="#000" stroke-width="1"/>`
    attrs.forEach((attr, j) => {
      svg += `<text x="${x + 4}" y="${y + headerH + 16 + j * 18}" font-family="sans-serif" font-size="10" fill="#000">${esc(attr)}</text>`
    })
    svg += `<line x1="${x}" y1="${y + headerH + attrH}" x2="${x + width}" y2="${y + headerH + attrH}" stroke="#000" stroke-width="1"/>`
    methods.forEach((method, j) => {
      svg += `<text x="${x + 4}" y="${y + headerH + attrH + 16 + j * 18}" font-family="sans-serif" font-size="10" fill="#000">${esc(method)}</text>`
    })

    boxes.push({ x, y, w: width, h: m.h })
    nodeBounds.set(m.node.id, { cx: x + width / 2, cy: y + m.h / 2, x, y, w: width, h: m.h })
  })

  const markers: string[] = []
  markers.push(markerDef('arrow'))
  markers.push(`<marker id="hollow-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#fff" stroke="#000" stroke-width="1"/></marker>`)
  markers.push(`<marker id="diamond" viewBox="0 0 12 8" refX="0" refY="4" markerWidth="10" markerHeight="8" orient="auto"><path d="M 0 4 L 6 0 L 12 4 L 6 8 z" fill="#fff" stroke="#000" stroke-width="1"/></marker>`)
  markers.push(`<marker id="filled-diamond" viewBox="0 0 12 8" refX="0" refY="4" markerWidth="10" markerHeight="8" orient="auto"><path d="M 0 4 L 6 0 L 12 4 L 6 8 z" fill="#000" stroke="#000" stroke-width="1"/></marker>`)

  edges.forEach((edge) => {
    const src = nodeBounds.get(edge.source)
    const tgt = nodeBounds.get(edge.target)
    if (!src || !tgt) return

    // 裁剪到两个框的边界：否则空心三角（继承/实现）会落在目标框内部，被框盖住看不见
    const { sx, sy, tx, ty } = clipToBoxes(src, tgt)

    const relData = edge.data || {}
    const relType = relData.relationType || 'association'

    const strokeAttr = 'stroke="#000" stroke-width="1.5"'
    let dashAttr = ''
    let markerStart = ''
    let markerEnd = `marker-end="url(#arrow)"`

    switch (relType) {
      case 'inheritance':
        markerEnd = `marker-end="url(#hollow-arrow)"`
        break
      case 'implementation':
        dashAttr = ' stroke-dasharray="8,4"'
        markerEnd = `marker-end="url(#hollow-arrow)"`
        break
      case 'dependency':
        dashAttr = ' stroke-dasharray="8,4"'
        break
      case 'aggregation':
        markerStart = `marker-start="url(#diamond)"`
        markerEnd = ''
        break
      case 'composition':
        markerStart = `marker-start="url(#filled-diamond)"`
        markerEnd = ''
        break
      default:
        break
    }

    const style = `${strokeAttr}${dashAttr} ${markerStart} ${markerEnd}`
    const caption = (value: unknown, x: number, y: number) => {
      if (!value) return
      const label = String(value)
      const w = textWidth(label, 10) + 6
      boxes.push({ x: x - w / 2, y: y - 10, w, h: 14 })
      svg += `<text x="${x}" y="${y}" font-family="sans-serif" font-size="10" text-anchor="middle" stroke="#fff" stroke-width="3" paint-order="stroke" fill="#333">${esc(label)}</text>`
    }
    const label = relData.label || edge.label
    if (edge.source === edge.target) {
      const x = src.x + src.w, right = x + 48
      const top = src.y + src.h / 4, bottom = top + src.h / 2
      boxes.push({ x, y: top, w: right - x, h: bottom - top })
      svg += `<path d="M ${x} ${top} H ${right} V ${bottom} H ${x}" fill="none" ${style}/>`
      caption(relData.sourceMultiplicity, x + 24, top - 6)
      caption(relData.targetMultiplicity, x + 24, bottom + 14)
      caption(label, right, src.cy + 3)
      return
    }
    svg += `<line x1="${sx}" y1="${sy}" x2="${tx}" y2="${ty}" ${style}/>`
    const len = Math.max(1, Math.hypot(tx - sx, ty - sy))
    const dx = (tx - sx) / len, dy = (ty - sy) / len
    const offset = Math.min(22, len / 4)
    caption(relData.sourceMultiplicity, sx + dx * offset - dy * 12, sy + dy * offset + dx * 12 + 3)
    caption(relData.targetMultiplicity, tx - dx * offset - dy * 12, ty - dy * offset + dx * 12 + 3)
    caption(label, (sx + tx) / 2 + dy * 12, (sy + ty) / 2 - dx * 12 + 3)
  })

  const bb = bounds(boxes)
  const pad = 40
  return wrapSvg(markers.join('') + svg, bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2)
}
// ====== Deployment SVG ======

export function deploymentSvg(nodes: DNode[], edges: Edge[]): string {
  const layout = deploymentLayout(nodes, edges)
  const parts: string[] = []
  for (const { points, x, y, label } of layout.links) {
    parts.push(`<polyline points="${points.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="#000" stroke-width="1.5" stroke-dasharray="8,4"/>`)
    if (label) parts.push(`<text x="${x}" y="${y + 4}" font-family="sans-serif" font-size="11" text-anchor="middle" stroke="#fff" stroke-width="5" paint-order="stroke" fill="#333">${esc(label)}</text>`)
  }
  for (const { node, x, y, w, h } of layout.nodes) {
    const cx = x + w / 2
    const type = node.type === 'node' ? 'device' : node.type
    const tech = String(node.data.technology || '')
    const nameY = y + h / 2 + (tech ? 4 : 10)
    parts.push('<g fill="#fff" stroke="#000" stroke-width="1.5">')
    if (type === 'database') {
      parts.push(`<path d="M ${x} ${y+12} V ${y+h-12} a ${w/2} 12 0 0 0 ${w} 0 V ${y+12} Z"/><ellipse cx="${cx}" cy="${y+12}" rx="${w/2}" ry="12"/>`)
    } else if (type === 'server') {
      parts.push(`<path d="M ${x} ${y+10} l 10 -10 H ${x+w} V ${y+h-10} l -10 10 H ${x} Z M ${x} ${y+10} H ${x+w-10} l 10 -10 M ${x+w-10} ${y+10} V ${y+h}"/>`)
    } else {
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`)
    }
    parts.push('</g><g font-family="sans-serif" text-anchor="middle">')
    if (type && type !== 'database' && type !== 'server') {
      parts.push(`<text x="${cx}" y="${nameY-18}" font-size="10" fill="#333">«${esc(type)}»</text>`)
    }
    parts.push(`<text x="${cx}" y="${nameY}" font-size="12">${esc(node.data.label)}</text>`)
    if (tech) parts.push(`<text x="${cx}" y="${nameY+18}" font-size="10" fill="#555">${esc(tech)}</text>`)
    parts.push('</g>')
  }
  return wrapSvg(parts.join(''), layout.x, layout.y, layout.width, layout.height)
}
