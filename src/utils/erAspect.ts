/** Prefer a compact landscape figure for document insertion. Compare real
 * occupied extents, including modules, without scaling labels or adding margins. */
export const ER_ASPECT = 4 / 3
export function erFootprint(w: number, h: number) {
  const fitted = Math.max(w, h * ER_ASPECT)
  return fitted + 0.42 * Math.sqrt(w * h) + 0.52 * Math.abs(w - h * ER_ASPECT) + 1.6 * Math.max(0, h - w)
}

type Part = { w: number; h: number; axis?: number }

/** Pack complete modules. Compare measured row bounds, including unequal
 * heights, so that a premature wrap cannot turn the page into a long strip. */
export function erRows(parts: Part[], gap: number, limits?: number[]) {
  if (!limits) {
    const area = parts.reduce((sum, p) => sum + (p.w + gap) * (p.h + gap), 0)
    const widest = Math.max(...parts.map(p => p.w))
    limits = [1, ER_ASPECT, 1.75, 2.25, 3, 4, Infinity].map(r => Math.max(widest, Math.sqrt(area * r)))
  }
  const measure = (limit: number) => {
    const rows = []
    let w = 0, h = 0
    for (let start = 0; start < parts.length;) {
      let end = start, width = 0, above = 0, below = 0
      while (end < parts.length && (end === start || width + gap + parts[end].w <= limit)) {
        const p = parts[end++]
        const axis = p.axis ?? p.h / 2
        width += p.w + (width ? gap : 0)
        above = Math.max(above, axis)
        below = Math.max(below, p.h - axis)
      }
      rows.push({ start, end, width, above, y: h })
      w = Math.max(w, width)
      h += above + below + gap
      start = end
    }
    return { rows, w, score: erFootprint(w, Math.max(0, h - gap)) }
  }
  const layout = limits.map(measure).reduce((a, b) => a.score <= b.score ? a : b)
  const offsets = []
  for (const row of layout.rows) {
    let x = (layout.w - row.width) / 2
    for (const part of parts.slice(row.start, row.end)) {
      offsets.push({ x, y: row.y + row.above - (part.axis ?? part.h / 2) })
      x += part.w + gap
    }
  }
  return { offsets, score: layout.score }
}
