import type { CanvasScene } from './canvasScene'
import { union, type Rect } from './canvasGeometry'
import { esc } from './svgCommon'

export interface PaperChoices {
  columns: 1 | 2
  landscape: boolean
  split: boolean
  color: boolean
  minPt: number
}
export const defaultPaper: PaperChoices = { columns: 1, landscape: false, split: true, color: false, minPt: 8 }

/** Balance the last strip with the first. Search only within the range
 * that fits the remaining pages, preferring cuts between entire shapes. */
function cuts(start: number, length: number, size: number, axis: 'x' | 'y', rects: Rect[], overlap: number) {
  const dim = axis === 'x' ? 'w' : 'h',
    result: { a: number; b: number }[] = []
  const end = start + length
  let a = start
  const count = Math.max(1, Math.ceil((length - overlap - 0.001) / (size - overlap)))
  for (let remaining = count; remaining > 1; remaining--) {
    const ideal = a + (end - a + (remaining - 1) * overlap) / remaining
    const lo = end - (remaining - 1) * (size - overlap),
      hi = a + size
    let b = ideal,
      least = Infinity
    for (let i = -32; i <= 32; i++) {
      const c = ideal + ((i >= 0 ? hi - ideal : ideal - lo) * i) / 32
      let score = Math.abs(c - ideal) / size
      for (const r of rects) {
        const left = r[axis],
          right = left + r[dim]
        if (c > left && c - overlap < right) score += c > left + overlap && c < right ? 5 : 1
      }
      if (score < least) {
        least = score
        b = c
      }
    }
    result.push({ a, b })
    a = b - overlap
  }
  result.push({ a, b: end })
  return result
}

/** Start in the orientation with the fewest sheets at the requested size. */
export function initialPaper(scene: CanvasScene): PaperChoices {
  const landscape = { ...defaultPaper, landscape: true }
  const a = layoutPaper(scene, defaultPaper),
    b = layoutPaper(scene, landscape)
  return b.pages < a.pages || (b.pages === a.pages && b.fitFont > a.fitFont) ? landscape : defaultPaper
}

export function layoutPaper(scene: CanvasScene, options: PaperChoices) {
  const [, vx, vy, vw, vh] = scene.svg.match(/viewBox="([^ ]+) ([^ ]+) ([^ ]+) ([^"]+)"/) ?? []
  const [x, y, w, h] = [vx, vy, vw, vh].map(Number)
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) throw new Error('Invalid SVG viewBox')
  const width = options.landscape ? 297 : 210,
    height = options.landscape ? 210 : 297
  const slotW = (width - 36 - 8 * (options.columns - 1)) / options.columns,
    slotH = height - 52
  const fs = [...scene.svg.matchAll(/font-size="([\d.]+)"/g)].reduce(
    (s, m) => Math.min(s, Number(m[1]) || 14),
    Infinity
  )
  const ptPerMm = ((Number.isFinite(fs) ? fs : 14) * 72) / 25.4
  const fit = Math.min(slotW / w, slotH / h, 0.62)
  const target = options.split ? Math.max(fit, options.minPt / ptPerMm) : fit
  // Cap subdivisions of extremely sparse imported drawings without dropping content.
  const scale = Math.min(target, (slotW * 10) / w, (slotH * 10) / h)
  const avoid: Rect[] = [...scene.boxes, ...scene.captions]
  // A free strip between two ellipses may still separate a field from its
  // owner. Penalize cutting the full orbit as well as each visible shape.
  const islands = new Map<string, Rect[]>()
  for (const b of scene.boxes) {
    if (b.kind === 'field') {
      const fields = islands.get(b.id) ?? []
      fields.push(b)
      islands.set(b.id, fields)
    }
  }
  for (const b of scene.boxes) {
    const fields = islands.get(b.id)
    if (fields && b.kind !== 'field') {
      const group = union([b, ...fields])
      avoid.push({ x: group.x - 2, y: group.y - 2, w: group.w + 4, h: group.h + 4 })
    }
  }
  const xs = cuts(x, w, slotW / scale, 'x', avoid, 5 / scale)
  const ys = cuts(y, h, slotH / scale, 'y', avoid, 5 / scale)
  const tiles = ys.flatMap((row, r) =>
    xs.map((col, c) => ({
      r: r + 1,
      c: c + 1,
      dx: (col.a - x) * scale,
      dy: (row.a - y) * scale,
      w: (col.b - col.a) * scale,
      h: (row.b - row.a) * scale,
    }))
  )
  return {
    width,
    height,
    slotW,
    slotH,
    scale,
    printedW: w * scale,
    printedH: h * scale,
    tiles,
    columns: options.columns,
    pages: Math.ceil(tiles.length / options.columns),
    font: scale * ptPerMm,
    fitFont: fit * ptPerMm,
  }
}

/** The iframe, download and print use the same physical page markup. No
 * scripts, external URLs, event handlers or editable handles are embedded. */
export function paperHtml(scene: CanvasScene, options: PaperChoices, title: string) {
  const plan = layoutPaper(scene, options)
  const { pages, width, height, slotW, slotH, printedW, printedH, tiles, columns } = plan
  const color = options.color ? '#334fc0' : '#111'
  const style = options.color
    ? '#source text{fill:#132453}#source :is(rect,ellipse,polygon)[fill="#fff"]{fill:#eef3ff}#source [stroke="#000"]{stroke:#334fc0}'
    : '#source text{fill:black}#source :is(rect,ellipse,polygon)[fill^="#f"]{fill:white}'
  const body = scene.svg.slice(scene.svg.indexOf('>') + 1, -6)
  const box = scene.svg.match(/viewBox="([^"]+)"/)![1]
  const sheets = Array.from({ length: pages }, (_, p) => {
    const plots = tiles
      .slice(p * columns, p * columns + columns)
      .map(
        t =>
          `<div class="slot"><div style="width:${t.w}mm;height:${t.h}mm;overflow:hidden"><svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" style="display:block;width:${printedW}mm;height:${printedH}mm;margin-left:-${t.dx}mm;margin-top:-${t.dy}mm"><use href="#source"/></svg></div>${tiles.length > 1 ? '<small>' + t.r + ' · ' + t.c + '</small>' : ''}</div>`
      )
      .join('')
    return `<section><header>${esc(title)}</header><main>${plots}</main><footer>${p + 1} / ${pages}</footer></section>`
  }).join('')
  return {
    plan,
    html: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(title)}</title><style>
@page{size:A4 ${options.landscape ? 'landscape' : 'portrait'};margin:0}
*{box-sizing:border-box}body{margin:0;background:#eef1f6;font:10pt Arial,sans-serif;color:${color}}
section{margin:5mm auto;background:white;width:${width}mm;height:${height}mm;padding:14mm 18mm;box-shadow:0 1mm 3mm #24304a20;break-after:page;overflow:hidden}
section:last-child{break-after:auto}header,footer{height:12mm;line-height:12mm;text-align:center;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
header{font-weight:bold;border-bottom:.25mm solid ${color}}
main{display:flex;gap:8mm}.slot{width:${slotW}mm;height:${slotH}mm;display:grid;place-content:center;position:relative}
small{position:absolute;bottom:0;right:0;color:#64748b}
${style}
@media screen{section{zoom:min(1,calc(95vw / ${width}mm),calc(94vh / ${height}mm))}}
@media print{body{background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}section{margin:0;box-shadow:none}}
</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute"><defs><g id="source">${body}</g></defs></svg>${sheets}</body></html>`,
  }
}
