import type { DiagramConfig, ERNotation } from '../types/diagram'
import { erSvg } from './svgExport'

type Box = {
  kind: 'rectangle' | 'diamond' | 'ellipse' | 'text'
  x: number; y: number; w: number; h: number
  label: string; fontSize?: number; dashed?: boolean; fill?: string
}
type Point = { x: number; y: number }

// Only consume the fixed primitive vocabulary emitted by erSvg. Using the preview's
// geometry keeps routing, field positions and cardinalities identical across formats.
export function erScene({ nodes, edges }: DiagramConfig, notation: ERNotation) {
  const svg = erSvg(nodes, edges, { notation })
  const boxes: Box[] = []
  const paths: Point[][] = []
  for (const [, tag, attrs, raw] of svg.matchAll(/<(rect|polygon|ellipse|text|line|path)\b([^>]*?)>(?:([^<]*)<\/text>)?/g)) {
    const a = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
    const x = Number(a.x), y = Number(a.y)
    if (tag === 'text') {
      const label = (raw || '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')
      const fontSize = Number(a['font-size'] || 14)
      const w = [...label].reduce((width, ch) => width + fontSize * (ch.charCodeAt(0) > 127 ? 1 : 0.6), 4)
      const left = x - (a['text-anchor'] === 'middle' ? w / 2 : a['text-anchor'] === 'end' ? w : 0)
      boxes.push({ kind: 'text', x: left, y: y - fontSize, w, h: fontSize * 1.4, label, fontSize })
    } else if (tag === 'rect') {
      if (!a.stroke) continue
      boxes.push({ kind: 'rectangle', x, y, w: +a.width, h: +a.height, label: '', dashed: !!a['stroke-dasharray'], fill: a.fill })
    } else if (tag === 'ellipse') {
      boxes.push({ kind: 'ellipse', x: +a.cx - +a.rx, y: +a.cy - +a.ry, w: 2 * +a.rx, h: 2 * +a.ry, label: '' })
    } else if (tag === 'polygon') {
      const pts = a.points.trim().split(/\s+/).map(pair => pair.split(',').map(Number))
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
      boxes.push({ kind: 'diamond', x: Math.min(...xs), y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), label: '' })
    } else if (tag === 'line') {
      if (a.stroke !== '#eee') paths.push([{ x: +a.x1, y: +a.y1 }, { x: +a.x2, y: +a.y2 }])
    } else if (a.stroke !== '#fff') {
      const coords = a.d.split(/[ML,\s]+/).filter(Boolean).map(Number)
      const points: Point[] = []
      for (let i = 0; i < coords.length; i += 2) points.push({ x: coords[i], y: coords[i + 1] })
      if (points.length >= 2) paths.push(points)
    }
  }
  return { boxes, paths }
}
