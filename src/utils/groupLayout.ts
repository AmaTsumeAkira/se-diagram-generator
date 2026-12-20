import { applyPositions, isPlaced, type Rect } from './canvasGeometry'
import type { DiagramConfig } from '../types/diagram'
import { buildExportGroups, unlinkedEllipses } from './exportGroups'
import { bounds, fontSize, textWidth } from './diagramGeometry'

type DNode = DiagramConfig['nodes'][number]
export type GroupType = 'entity' | 'usecase'

export const ACTOR_WIDTH = 55
export const ACTOR_HEIGHT = 102
export const ACTOR_BOX_HEIGHT = 146
export const ACTOR_HAND_Y = 40

// 角色和用例的端口与相对方位无关。角色框的高度还包含下方的名称。
export function getUseCasePort(box: Rect, kind: 'actor' | 'usecase') {
  return kind === 'actor'
    ? { x: box.x + box.w, y: box.y + ACTOR_HAND_Y }
    : { x: box.x, y: box.y + box.h / 2 }
}

export function getUseCasePath(actor: Rect, ellipse: Rect) {
  const hand = getUseCasePort(actor, 'actor'), left = getUseCasePort(ellipse, 'usecase')
  if (left.x > hand.x) return [hand, left]

  // 拖到角色背后时仍从右手出线，绕到椭圆外侧，防止箭头被填充色盖住。
  const rightX = hand.x + 12, leftX = left.x - 12
  const ellipseBottom = ellipse.y + ellipse.h, actorBottom = actor.y + actor.h
  const y = ellipseBottom < actor.y ? (ellipseBottom + actor.y) / 2
    : actorBottom < ellipse.y ? (actorBottom + ellipse.y) / 2 : Math.min(actor.y, ellipse.y) - 12
  return [hand, { x: rightX, y: hand.y }, { x: rightX, y }, { x: leftX, y }, { x: leftX, y: left.y }, left]
}

export function groupBox(node: DNode) {
  const w = node.type === 'actor' ? ACTOR_WIDTH : node.type === 'rectangle' ? node.data.nodeW! : node.data.rx! * 2
  const h = node.type === 'actor' ? ACTOR_BOX_HEIGHT : node.type === 'rectangle' ? node.data.nodeH! : node.data.ry! * 2
  return { ...node.position, w, h, id: node.id }
}

/** One placement for the interactive canvas and the full/split SVG and PNG exports. */
export function groupLayout(type: GroupType, config: DiagramConfig) {
  const all = buildExportGroups(type, config.nodes, config.edges)
  const groups = all.filter(g => g.owner)
  const useCase = type === 'usecase'
  const cols = Math.max(1, Math.ceil(Math.sqrt(groups.length)))
  const labelWidth = (n: DNode) => textWidth(n.data.label || '', fontSize(n.data))
  const radius = (node: DNode) => Math.ceil(labelWidth(node) / 2) + (useCase ? 18 : 14)
  const rx = Math.max(useCase ? 55 : 45, ...all.flatMap(g => g.children.map(radius)))
  const ry = useCase ? 15 : 18
  const count = Math.max(1, ...groups.map(g => g.children.length))
  const ownerW = Math.max(useCase ? 55 : 90, ...groups.map(g => labelWidth(g.owner!) + (useCase ? 0 : 24)))
  const orbit = (n: number) => Math.max(100 + n * 10 + (rx - 45), ownerW / 2 + rx + 24)
  const cellW = useCase ? 220 + rx * 2 + ownerW - ACTOR_WIDTH : 2 * (orbit(count) + rx + 20)
  const cellH = useCase ? Math.max(180, count * 48 + 40) : 2 * (Math.ceil(orbit(count) * 0.55) + 40)
  const nodes: DNode[] = []
  const edges: DiagramConfig['edges'] = []
  const cells: { x: number; y: number; w: number; h: number }[] = []

  function ellipse(node: DNode, cx: number, cy: number, r: number) {
    nodes.push({ ...node, data: { ...node.data, rx: r, ry },
      position: { x: cx - r, y: cy - ry }, zIndex: 10 })
  }

  groups.forEach(({ owner, children, edges: links }, index) => {
    if (!owner) return
    const x = index % cols * cellW, y = Math.floor(index / cols) * cellH
    cells.push({ x, y, w: cellW, h: cellH })
    const cx = x + cellW / 2, cy = y + cellH / 2
    const n = children.length
    if (useCase) {
      nodes.push({ ...owner, position: { x: x + 40 + (ownerW - ACTOR_WIDTH) / 2, y: cy - ACTOR_HAND_Y } })
      const r = Math.max(55, ...children.map(radius))
      children.forEach((child, i) => ellipse(child, x + 125 + ownerW + rx, cy + (i - (n - 1) / 2) * 48, r))
    } else {
      const w = Math.max(90, labelWidth(owner) + 24)
      nodes.push({ ...owner, data: { ...owner.data, nodeW: w, nodeH: 36 },
        position: { x: cx - w / 2, y: cy - 18 }, zIndex: 20 })
      const a = orbit(n), b = Math.round(a * 0.55)
      children.forEach((child, i) => {
        const angle = -Math.PI / 2 + 2 * Math.PI * i / n
        ellipse(child, cx + a * Math.cos(angle), cy + b * Math.sin(angle), rx)
      })
    }
    const ids = new Set(children.map(child => child.id))
    edges.push(...links.filter(link => ids.has(link.target)))
  })
  const bottom = Math.ceil(groups.length / cols) * cellH
  for (const { node, cx, cy } of unlinkedEllipses(all, bottom, rx, ry)) {
    ellipse(node, cx, cy, rx)
    cells.push({ x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 })
  }
  // A shared use case has one shape and several incident links.
  const unique = [...new Map(nodes.map(n => [n.id, n])).values()]
  if (!unique.some(n => isPlaced(n.data.views?.main))) return { nodes: unique, edges, bounds: bounds(cells) }
  const boxes = applyPositions(config, unique.map(groupBox))
  return { nodes: unique.map((n,i) => ({ ...n, position: { x: boxes[i].x, y: boxes[i].y } })), edges, bounds: bounds(boxes) }
}
