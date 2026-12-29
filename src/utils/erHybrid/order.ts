import type { LayoutGraph } from './graph'

export function rootOrder(g: LayoutGraph) {
  const { order, degree, central, block, blockSizes, dist } = g
  const score = (i: number) => degree[i] * 1.25 - central[i] + (blockSizes[block[i]] > 1 ? 0.8 : 0)
  const first = order.reduce((i, j) => (score(i) >= score(j) ? i : j))
  const farthest = order.slice().sort((a, b) => dist[first][b] - dist[first][a] || score(b) - score(a))[0]
  return [first, farthest]
}

export type Step = { i: number; links: number[][]; future: number }

// Complete each bridge-free block before its pending pendant subtrees.
export function orderPlan(g: LayoutGraph, root: number, mode: number, hint: number[][] | null) {
  const { n, order, adj, edges, inc, degree, central, block, blockSizes, dist } = g
  const used = Array<boolean>(n).fill(false),
    counts = Array<number>(n).fill(0),
    seq: Step[] = []
  let last = root
  const active = new Set<number>()
  for (let s = 0; s < n; s++) {
    let i = root
    if (s) {
      let best = -Infinity
      for (const j of order)
        if (!used[j] && counts[j]) {
          const future = adj[j].reduce((v, b) => v + Number(!used[b] && counts[b] > 0), 0)
          const cluster = active.has(block[j]) && blockSizes[block[j]] > 1 ? 1 : 0
          const priority = counts[j] * 60 + future * 8 + cluster * 12
          let tie = degree[j] * 1.1 - central[j] * 0.45
          if (mode === 1) tie = degree[j] + dist[root][j] * 1.8
          if (mode === 2) tie = degree[j] * 1.6 - dist[last][j] * 1.4 + Number(block[j] === block[last]) * 1.6
          if (mode === 3) tie = -degree[j] * 1.4 + dist[root][j] * 2
          if (hint)
            tie +=
              1.5 *
              adj[j].reduce(
                (v, b) =>
                  v + (used[b] ? 1 / Math.max(0.2, Math.hypot(hint[b][0] - hint[j][0], hint[b][1] - hint[j][1])) : 0),
                0,
              )
          const p = priority + tie + (mode & 1 ? j : -j) * 1e-4
          if (p > best) {
            i = j
            best = p
          }
        }
    }
    const links = inc[i].map((k) => [k, edges[k][0] === i ? edges[k][1] : edges[k][0]]).filter((x) => used[x[1]])
    links.sort((a, b) => degree[b[1]] - degree[a[1]] || a[0] - b[0])
    seq.push({ i, links, future: degree[i] - links.length })
    last = i
    used[i] = true
    active.add(block[i])
    for (const j of adj[i]) counts[j]++
  }
  return seq
}
