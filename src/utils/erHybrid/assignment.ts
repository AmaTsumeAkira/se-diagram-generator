// Rectangular Hungarian assignment: each center receives a distinct nearby grid site.
export function assignSites(xy: number[][]) {
  const sites = new Map<string, number[]>()
  for (const [x, y] of xy)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const p = [Math.round(x) + dx, Math.round(y) + dy]
        sites.set(p.join(), p)
      }
  const n = xy.length
  let cells = [...sites.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (cells.length < n) {
    const r = Math.ceil(Math.sqrt(n))
    cells = []
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) cells.push([i, j])
  }
  const m = cells.length
  const u = new Float64Array(n + 1),
    v = new Float64Array(m + 1)
  const match = new Int32Array(m + 1),
    via = new Int32Array(m + 1)
  for (let i = 1; i <= n; i++) {
    match[0] = i
    const slack = new Float64Array(m + 1).fill(Infinity)
    const used = new Uint8Array(m + 1)
    let j = 0
    do {
      used[j] = 1
      const r = match[j],
        [x, y] = xy[r - 1]
      let step = Infinity,
        next = 0
      for (let k = 1; k <= m; k++)
        if (!used[k]) {
          const cell = cells[k - 1]
          const cost = (x - cell[0]) ** 2 + (y - cell[1]) ** 2 - u[r] - v[k]
          if (cost < slack[k]) {
            slack[k] = cost
            via[k] = j
          }
          if (slack[k] < step) {
            step = slack[k]
            next = k
          }
        }
      for (let k = 0; k <= m; k++)
        if (used[k]) {
          u[match[k]] += step
          v[k] -= step
        } else slack[k] -= step
      j = next
    } while (match[j] !== 0)
    while (j !== 0) {
      const k = via[j]
      match[j] = match[k]
      j = k
    }
  }
  const result: number[][] = []
  for (let j = 1; j <= m; j++) if (match[j]) result[match[j] - 1] = cells[j - 1]
  return result
}
