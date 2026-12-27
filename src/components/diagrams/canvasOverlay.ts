import { getUseCasePort } from '../../utils/groupLayout'
import { center, type Point, type Rect } from '../../utils/canvasGeometry'
import type { CanvasScene } from '../../utils/canvasScene'
import { esc } from '../../utils/svgCommon'
import type { Gesture } from './SvgCanvas'

export interface DragPreview {
  box?: Rect
  shift?: Map<string, Point>
  line?: Point[]
  target?: string
  guides?: { x?: number; y?: number }
}

const accent = 'var(--accent)'
const vertices = (line: Point[]) => line.map(p => p.x + ',' + p.y).join(' ')
const handle = (id: string, gesture: Gesture, p: Point) =>
  `<circle data-er-id="${esc(id)}" data-gesture="${gesture}" cx="${p.x}" cy="${p.y}" r="6" fill="${accent}" stroke="var(--surface)" stroke-width="2" style="cursor:crosshair"/>`
function outline(b: Rect, fill = 'transparent', dashed = false) {
  return `<rect x="${b.x - 3}" y="${b.y - 3}" width="${b.w + 6}" height="${b.h + 6}" rx="5" fill="${fill}" stroke="${accent}" stroke-width="1.7" vector-effect="non-scaling-stroke" ${dashed ? 'stroke-dasharray="4 3"' : ''}/>`
}

/** Compose handles last and only on screen. SVG/Word/export paths stay free of UI. */
export function canvasOverlay(
  scene: CanvasScene,
  ids: string[],
  ports: boolean,
  attribute: boolean,
  preview: DragPreview,
  canLink: boolean
) {
  let strokes = '',
    shapes = '',
    handles = '',
    marks = ''
  const selected = new Set(ids)
  if (!attribute)
    for (const line of scene.lines) {
      const coords = vertices(line.points)
      if (!coords) continue
      const on = selected.has(line.id)
      strokes += `<polyline data-er-id="${esc(line.id)}" points="${coords}" fill="none" stroke="transparent" stroke-width="12" vector-effect="non-scaling-stroke" pointer-events="stroke" style="cursor:pointer"/>`
      if (on)
        marks += `<polyline points="${coords}" fill="none" stroke="${accent}" stroke-width="3" opacity=".55" vector-effect="non-scaling-stroke"/>`
      if (ports && ids.length === 1 && (on || selected.has(line.source) || selected.has(line.target))) {
        if (on || selected.has(line.source)) handles += handle(line.id, 'sourceSide', line.points[0])
        if (on || selected.has(line.target)) handles += handle(line.id, 'targetSide', line.points.at(-1)!)
      }
    }
  for (const b of scene.boxes) {
    if (b.kind === 'field') continue
    const on = selected.has(b.id)
    if (!attribute)
      shapes += `<rect data-er-id="${esc(b.id)}" data-shape="${esc(b.kind || 'node')}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="transparent" style="cursor:${b.locked ? 'pointer' : 'move'}"/>`
    if (on || preview.target === b.id) {
      const x = b.x - 3,
        y = b.y - 3,
        r = x + b.w + 6,
        t = y + b.h + 6
      marks += `<polyline points="${x},${y} ${r},${y} ${r},${t} ${x},${t} ${x},${y}" fill="var(--selection-fill)" stroke="${accent}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`
    }
    if (b.locked)
      marks += `<g transform="translate(${b.x + b.w - 8} ${b.y})"><circle r="9" fill="var(--body-text)"/><path d="M -3 0 v -2 a 3 3 0 0 1 6 0 v 2" stroke="var(--surface)" fill="none"/><rect x="-4" y="-1" width="8" height="6" rx="1" fill="var(--surface)"/></g>`
    if (on && ids.length === 1 && canLink && b.kind !== 'diamond' && b.kind !== 'message') {
      const port = b.kind === 'actor' || b.kind === 'usecase'
        ? getUseCasePort(b, b.kind) : { x: b.x + b.w + 8, y: b.y + 6 }
      handles += handle(b.id, 'connect', port)
    }
    const p = preview.shift?.get(b.id)
    if (p) marks += outline({ ...b, ...p }, 'var(--focus-ring)', true)
    if (preview.guides && !on) {
      const c = center(b)
      for (const [id, p] of preview.shift ?? []) {
        const moved = scene.boxes.find(s => s.id === id)
        if (!moved) continue
        const d = center({ ...moved, ...p })
        if (Math.abs(c.x - d.x) < 0.1 || Math.abs(c.y - d.y) < 0.1)
          marks += `<line x1="${c.x}" y1="${c.y}" x2="${d.x}" y2="${d.y}" stroke="${accent}" stroke-dasharray="4 3"/>`
      }
    }
  }
  if (preview.box) marks += outline(preview.box, 'var(--selection-fill)', true)
  if (preview.line)
    marks += `<polyline points="${vertices(preview.line)}" fill="none" stroke="${accent}" stroke-dasharray="5 3" stroke-width="2"/>`
  return (
    scene.svg.slice(0, -6) + strokes + shapes + '<g pointer-events="none">' + marks + '</g>' + handles + '</svg>'
  )
}
