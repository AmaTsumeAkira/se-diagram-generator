import type { DiagramConfig, ERNotation } from '../types/diagram'
import { erScene } from './erScene'
import type { Primitive } from './erPrimitives'
import { esc, wrapSvg } from './svgCommon'

function draw(item: Primitive, office = false): string {
  if (item.kind === 'path') {
    const { points, weight, bridge, decorative } = item
    if (points.length === 2 && weight <= 1.2) {
      const [a, b] = points
      return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${decorative ? '#eee' : '#000'}" stroke-width="${weight}"/>`
    }
    const d = points.map(({ x, y }, i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ')
    const underlay = bridge ? `<path d="${d}" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="butt" stroke-linejoin="round"/>` : ''
    return underlay + `<path d="${d}" stroke="#000" stroke-width="${weight}" fill="none" stroke-linecap="square"/>`
  }
  const { x, y, w, h, fill, weight, dashed } = item
  if (item.kind === 'text') {
    const { origin, anchor, centered, bold, halo, family, underline, fontSize, label } = item
    const font = family || "'SimHei', 'Microsoft YaHei', sans-serif"
    const attrs = [
      centered && !office && 'dominant-baseline="middle"',
      bold && 'font-weight="bold"',
      halo && !office && 'stroke-linejoin="round" stroke-linecap="round" stroke-width="4" stroke="#fff" paint-order="stroke fill"',
      underline && 'text-decoration="underline"',
    ].filter(Boolean).join(' ')
    // Some office readers paint the white stroke over the text. Use a
    // separate backing and an explicit baseline for portable SVG labels.
    const backing = office && halo ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/>` : ''
    const baseline = origin!.y + (office && centered ? fontSize! * 0.35 : 0)
    return backing + `<text x="${origin!.x}" y="${baseline}" font-family="${esc(font)}" font-size="${fontSize}" text-anchor="${anchor || 'middle'}" fill="${fill || '#000'}" ${attrs}>${esc(label)}</text>`
  }
  const cx = x + w / 2, cy = y + h / 2
  const stroke = item.decorative ? '' : ` stroke="#000" stroke-width="${weight ?? 1.5}"`
  const style = `fill="${fill || '#fff'}"${stroke}`
  if (item.kind === 'diamond') {
    return `<polygon points="${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}" ${style} stroke-linejoin="round"/>`
  }
  if (item.kind === 'ellipse') {
    return `<ellipse cx="${cx}" cy="${cy}" rx="${w / 2}" ry="${h / 2}" ${style}${dashed ? ' stroke-dasharray="5,3"' : ''}/>`
  }
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${style}${dashed ? ' stroke-dasharray="6,4"' : ''}/>`
}

export function erOfficeSvg({ items, x, y, w, h }: ReturnType<typeof erScene>) {
  return wrapSvg(items.map(item => draw(item, true)).join(''), x, y, w, h)
}

/** Drag handles are only present on the live canvas. All file formats use the same scene. */
export function erSceneSvg({ items, x, y, w, h }: ReturnType<typeof erScene>, interactive = false): string {
  let body = ''
  for (const [i, item] of items.entries()) {
    const drag = interactive && item.kind !== 'path' && item.drag
    const prev = items[i - 1], next = items[i + 1]
    if (drag && (prev?.kind === 'path' || prev?.drag !== drag)) {
      const field = drag.field === undefined ? '' : ` data-er-field="${drag.field}"`
      body += `<g data-er-id="${esc(drag.id)}"${field}>`
    }
    body += draw(item)
    if (drag && (next?.kind === 'path' || next?.drag !== drag)) body += '</g>'
  }
  return wrapSvg(body, x, y, w, h)
}

export function erSvg(nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges'], opts: { notation?: ERNotation } = {}): string {
  return erSceneSvg(erScene({ nodes, edges }, opts.notation || 'chen'))
}
