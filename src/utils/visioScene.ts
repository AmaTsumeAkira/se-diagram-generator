import { orthogonalLinks } from './flowRouting'
import { classLayout } from './classLayout'
import { flowScene } from './flowSvg'
import dagre from 'dagre'
import type { Edge, Node } from '@xyflow/react'
import type { DiagramNodeData } from '../types/diagram'
import { textWidth } from './diagramGeometry'

type DNode = Node<DiagramNodeData>
export type Point = { x: number; y: number }

export interface NodeBox extends Point {
  id: string
  label: string
  w: number
  h: number
  kind?: 'actor' | 'rectangle' | 'capsule' | 'diamond' | 'ellipse' | 'text' | 'inputOutput' | 'document' | 'subprocess'
  fontSize?: number
  underline?: boolean
  bold?: boolean
  halo?: boolean
  dashed?: boolean
  fill?: string
  angle?: number
  rounding?: number
}

export interface EdgeLine {
  id: string
  points: Point[]
  dashed?: boolean
  arrow?: 'filled' | 'open' | 'hollow'
  color?: string
}

export function edgeLabel(e: Edge): string {
  return String(e.data?.label || e.label || '')
}

// 直线的 Width 或 Height 可能为零，单独生成文本框避免连线压住文字。
export function caption(id: string, label: string, cx: number, cy: number, fontSize = 13): NodeBox {
  const lines = label.split('\n')
  const w = Math.max(...lines.map(l => textWidth(l, fontSize))) + 8
  const h = fontSize * 1.5 * lines.length
  return { id, kind: 'text', x: cx - w / 2, y: cy - h / 2, w, h, label, fontSize }
}

export function sequenceScene(nodes: DNode[], edges: Edge[]) {
  const participants = nodes.filter(n => n.type === 'participant')
  const headerH = 54
  const colW = Math.max(220, ...participants.map(n => textWidth(n.data.label, 16) + 80),
    ...edges.map(e => textWidth(edgeLabel(e), 13) + 40))
  const boxes: NodeBox[] = participants.map((n, i) => {
    const w = Math.max(130, textWidth(n.data.label, 16) + 24)
    return { id: n.id, label: n.data.label, x: i * colW - w / 2, y: 0, w, h: headerH }
  })
  const centers = new Map(boxes.map(b => [b.id, b.x + b.w / 2]))
  const messages: EdgeLine[] = []
  let y = headerH + 54
  edges.forEach((e, i) => {
    const x = centers.get(e.source), endX = centers.get(e.target)
    if (x == null || endX == null) return
    const type = e.data?.messageType
    const label = edgeLabel(e)
    const self = x === endX
    const right = x + Math.max(54, textWidth(label, 13) + 24)
    const points = self
      ? [{ x, y }, { x: right, y }, { x: right, y: y + 26 }, { x, y: y + 26 }]
      : [{ x, y }, { x: endX, y }]
    messages.push({
      id: `m${i}`, points, dashed: type === 'return',
      arrow: type === 'async' || type === 'return' ? 'open' : 'filled',
    })
    if (label) boxes.push(caption(`msg${i}`, label, (x + (self ? right : endX)) / 2, y - 14))
    y += self ? 80 : 54
  })
  const lines: EdgeLine[] = Array.from(centers, ([id, x]) => ({
    id: `life-${id}`, dashed: true, color: '#808080', points: [{ x, y: headerH }, { x, y }],
  }))
  return { boxes, lines: lines.concat(messages) }
}

function classBox(n: DNode): NodeBox {
  const { data } = n
  const stereotype = data.stereotype || (n.type === 'interface' ? 'interface' : n.type === 'enum' ? 'enumeration' : '')
  const attrs = Array.isArray(data.attributes) ? data.attributes : []
  const methods = Array.isArray(data.methods) ? data.methods : []
  const lines = [stereotype && `«${stereotype}»`, data.label, ...attrs, ...methods].filter(Boolean).map(String)
  const w = Math.max(200, ...lines.map(l => textWidth(l, 14) + 32))
  const h = Math.max(82, lines.length * 18 + 16)
  return { id: n.id, label: lines.join('\n'), x: 0, y: 0, w, h, fontSize: 14 }
}

function activityBox(n: DNode): NodeBox {
  const label = n.data.label
  const tw = textWidth(label, 16)
  const base = { id: n.id, x: 0, y: 0 }
  switch (n.type) {
    case 'start':
    case 'end':
      return { ...base, label: '', kind: 'ellipse', w: 28, h: 28, fill: n.type === 'start' ? '#000000' : '#FFFFFF' }
    case 'fork':
    case 'join':
      return { ...base, label: '', w: 120, h: 8, fill: '#000000' }
    case 'decision':
      return { ...base, label, kind: 'diamond', w: Math.max(130, tw * 1.5 + 32), h: 78 }
    default:
      return { ...base, label, w: Math.max(120, tw + 32), h: 52, rounding: 10 }
  }
}

// Dagre 的端点落在矩形框上。圆和菱形需要沿相同射线向内收至真实边界。
function clipEndpoint(box: NodeBox, endpoint: Point): Point {
  if (box.kind !== 'ellipse' && box.kind !== 'diamond') return endpoint
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2
  const dx = endpoint.x - cx, dy = endpoint.y - cy
  const u = Math.abs(dx) * 2 / box.w, v = Math.abs(dy) * 2 / box.h
  const scale = box.kind === 'diamond' ? u + v : Math.hypot(u, v)
  return scale ? { x: cx + dx / scale, y: cy + dy / scale } : endpoint
}

function endpointCaption(id: string, label: string, start: Point, next: Point): NodeBox {
  const dx = next.x - start.x, dy = next.y - start.y
  const len = Math.hypot(dx, dy) || 1
  const w = textWidth(label, 12) + 8
  const vertical = Math.abs(dy) >= Math.abs(dx)
  const distance = vertical ? 16 : w / 2 + 6
  const x = start.x + dx * distance / len + (vertical ? w / 2 + 9 : 0)
  const y = start.y + dy * distance / len - (vertical ? 0 : 14)
  return caption(id, label, x, y, 12)
}

function classRelation(line: EdgeLine, edge: Edge, boxes: NodeBox[]) {
  const { points, id } = line
  const a = points[0], b = points[1]
  const relation = edge.data?.relationType
  if (relation === 'composition' || relation === 'aggregation') {
    // 用同一菱形几何分别填黑/填白，避免不同查看器对实心菱形箭头编号解释不一致。
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    const w = 18, h = 12
    boxes.push({
      id: `${id}-diamond`, label: '', kind: 'diamond', w, h, angle: -angle,
      x: a.x + (Math.cos(angle) - 1) * w / 2, y: a.y + Math.sin(angle) * w / 2 - h / 2,
      fill: relation === 'composition' ? '#000000' : '#FFFFFF',
    })
  } else {
    line.arrow = relation === 'inheritance' || relation === 'implementation' ? 'hollow' : 'open'
    line.dashed = relation === 'implementation' || relation === 'dependency'
  }
  const source = String(edge.data?.sourceMultiplicity ?? '')
  const target = String(edge.data?.targetMultiplicity ?? '')
  if (source) boxes.push(endpointCaption(`${id}-source`, source, a, b))
  if (target) boxes.push(endpointCaption(`${id}-target`, target, points.at(-1)!, points.at(-2)!))
}

/** 类图与活动图按实际形状和文字尺寸布线，保留自环、平行边及折点。 */
export function umlScene(kind: 'class' | 'activity', nodes: DNode[], edges: Edge[]) {
  const boxes = nodes.map(kind === 'class' ? classBox : activityBox)
  const manual=nodes.some(n=>n.data.views?.main)
  const layout=manual ? new Map((kind==='class'?classLayout(nodes,edges):
    [...flowScene(nodes,edges,true).placed.values()].map(b=>({...b,id:b.node.id}))).map(b=>[b.id,b])):undefined
  for (const b of boxes) {
    const pos=layout?.get(b.id)
    if(pos) Object.assign(b,{x:pos.x,y:pos.y,w:pos.w,h:pos.h,fontSize:kind==='class'?11:13})
  }
  const routes=manual?orthogonalLinks(boxes,edges):undefined
  const lines: EdgeLine[] = []
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  graph.setGraph({ rankdir: kind === 'class' ? 'BT' : 'TB', ranksep: 86, nodesep: 88, edgesep: 50 })
  const ids = new Map(nodes.map((node, i) => [node.id, 'n' + i]))
  const byId = new Map(boxes.map(b => [b.id, b]))
  for (const b of boxes) graph.setNode(ids.get(b.id)!, { width: b.w, height: b.h })
  const links = edges.flatMap((edge, i) => {
    const v = ids.get(edge.source), w = ids.get(edge.target)
    if (!v || !w) return []
    const key = { v, w, name: 'e' + i }
    let label = edgeLabel(edge)
    if (kind === 'activity') {
      const guard = String(edge.data?.guard || label)
      label = guard ? `[${guard}]` : ''
    }
    const text = caption(`${key.name}-label`, label, 0, 0)
    graph.setEdge(key, { labelpos: 'r', width: label ? text.w : 0, height: label ? text.h : 0 })
    return [{ edge, key, text }]
  })
  if (nodes.length) dagre.layout(graph)
  for (const node of nodes) {
    const b = byId.get(node.id)!
    const { x, y } = manual?{x:b.x+b.w/2,y:b.y+b.h/2}:graph.node(ids.get(node.id)!)
    b.x = x - b.w / 2
    b.y = y - b.h / 2
    if (node.type === 'end') {
      boxes.push({ ...b, id: `${b.id}-dot`, x: x - 9, y: y - 9, w: 18, h: 18, fill: '#000000' })
    }
    if (kind === 'activity' && !b.label && node.data.label) {
      const text = caption(`${b.id}-label`, node.data.label, 0, y)
      text.x = b.x + b.w + 8
      boxes.push(text)
    }
  }
  for (const { edge, key, text } of links) {
    const route = routes?.get(edge.id) ?? graph.edge(key)
    const points = route.points
    points[0] = clipEndpoint(byId.get(edge.source)!, points[0])
    points[points.length - 1] = clipEndpoint(byId.get(edge.target)!, points.at(-1)!)
    const line: EdgeLine = { id: key.name, points }
    if (kind === 'class') classRelation(line, edge, boxes)
    else line.arrow = 'filled'
    lines.push(line)
    if (text.label) boxes.push({ ...text, x: route.x - text.w / 2, y: route.y - text.h / 2 })
  }
  return { boxes, lines }
}
