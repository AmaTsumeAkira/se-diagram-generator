import { textWidth } from './diagramGeometry'
import type { AttributeTarget } from '../types/diagram'

/** Coordinates are in document space, independent of the UI viewport and file format. */
export type Point = { x: number; y: number }
type TextStyle = {
  drag?: AttributeTarget
  /** Editable formats can attach this caption directly to its shape. */
  ownerId?: string
  anchor?: 'start' | 'middle' | 'end'
  centered?: boolean
  bold?: boolean
  halo?: boolean
  underline?: boolean
  family?: string
  fill?: string
}
type BoxStyle = TextStyle & {
  nodeId?: string
  dashed?: boolean
  weight?: number
  decorative?: boolean
}
export type ErBox = BoxStyle & {
  kind: 'rectangle' | 'diamond' | 'ellipse' | 'text'
  x: number; y: number; w: number; h: number
  label: string
  fontSize?: number
  origin?: Point
}
type ErPath = {
  relationship?: string
  kind: 'path'
  points: Point[]
  weight: number
  bridge?: boolean
  decorative?: boolean
}
export type Primitive = ErBox | ErPath

export function rectangle(x: number, y: number, w: number, h: number, style: BoxStyle = {}): ErBox {
  return { kind: 'rectangle', x, y, w, h, label: '', ...style }
}

export function centeredShape(kind: 'diamond' | 'ellipse', x: number, y: number, rx: number, ry: number, style: BoxStyle): ErBox {
  return { kind, x: x - rx, y: y - ry, w: rx * 2, h: ry * 2, label: '', ...style }
}

export function textBox(x: number, y: number, label: string, fontSize: number, style: TextStyle = {}): ErBox {
  const w = textWidth(label, fontSize) + 4
  const left = x - (style.anchor === 'start' ? 0 : style.anchor === 'end' ? w : w / 2)
  const top = y - fontSize * (style.centered ? 0.7 : 1)
  return { kind: 'text', x: left, y: top, w, h: fontSize * 1.4, label, fontSize, origin: { x, y }, ...style }
}

export function path(points: number[][], weight = 1.5, bridge = false): ErPath {
  return { kind: 'path', points: points.map(([x, y]) => ({ x, y })), weight, bridge }
}

/** Preserve paint order for vector rendering and offer editable shapes to document exporters. */
export function scene(items: Primitive[], x: number, y: number, w: number, h: number) {
  const boxes: ErBox[] = []
  const paths: Point[][] = []
  let right = x + w, bottom = y + h
  for (const item of items) {
    if (item.decorative) continue
    if (item.kind === 'path') {
      paths.push(item.points)
    } else {
      boxes.push(item)
      // Labels and group frames can extend outside the original entity bounds.
      x = Math.min(x, item.x - 4)
      y = Math.min(y, item.y - 4)
      right = Math.max(right, item.x + item.w + 4)
      bottom = Math.max(bottom, item.y + item.h + 4)
    }
  }
  return { items, boxes, paths, x, y, w: right - x, h: bottom - y }
}
