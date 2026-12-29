import type { LayoutGraph } from './graph'

// Symmetric Jacobi rotations. The grid branch accepts at most 28 entities.
// Encode the four leading non-constant modes of D^(-1/2) A D^(-1/2).
function spectral({ n, adj, degree, order }: LayoutGraph) {
  const a = order.map((i) =>
    Float64Array.from(order, (j) => (adj[i].includes(j) ? 1 / Math.sqrt(degree[i] * degree[j]) : 0)),
  )
  const v = order.map((i) => Float64Array.from(order, (j) => Number(i === j)))
  for (let sweep = 0; sweep < 32; sweep++) {
    let changed = false
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const z = a[i][j]
        if (Math.abs(z) < 1e-13) continue
        changed = true
        const tau = (a[j][j] - a[i][i]) / (2 * z)
        const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau))
        const c = 1 / Math.sqrt(1 + t * t),
          s = t * c
        a[i][i] -= t * z
        a[j][j] += t * z
        a[i][j] = a[j][i] = 0
        for (let k = 0; k < n; k++) {
          if (k !== i && k !== j) {
            const u = a[k][i],
              w = a[k][j]
            a[i][k] = a[k][i] = c * u - s * w
            a[j][k] = a[k][j] = s * u + c * w
          }
          const x = v[k][i],
            y = v[k][j]
          v[k][i] = c * x - s * y
          v[k][j] = s * x + c * y
        }
      }
    if (!changed) break
  }
  // Symmetric graphs can tie in both eigenvalue and absolute amplitude.
  // Break numerical ties by canonical node order so the browser and API agree.
  const modes = order
    .slice()
    .sort((i, j) => Math.round(a[j][j] * 1e11) - Math.round(a[i][i] * 1e11))
    .slice(1, 5)
  const scales = modes.map((k) => {
    const pivot = order.reduce((u, i) => (Math.abs(v[i][k]) > Math.abs(v[u][k]) + 1e-11 ? i : u))
    return Math.sign(v[pivot][k]) * Math.sqrt(n)
  })
  return order.map((i) => modes.map((k, j) => v[i][k] * scales[j]))
}

function encode(g: LayoutGraph) {
  const { n, adj, dist, degree, central, inc, dh, w, sx, order } = g
  const modes = spectral(g)
  let a = 0,
    b = 0
  for (const i of order)
    for (const j of order)
      if (dist[i][j] > dist[a][b]) {
        a = i
        b = j
      }
  const farthest = (score: (i: number) => number) => order.reduce((best, i) => (score(i) > score(best) ? i : best))
  const side = farthest((i) => dist[a][i] + dist[b][i])
  const other = farthest((i) => dist[side][i] + Math.min(dist[a][i], dist[b][i]) * 0.6)
  const diameter = dist[a][b]
  return order.map((i) => {
    const neighbors = adj[i],
      d = degree[i]
    const shared = neighbors.reduce((sum, j) => sum + adj[j].filter((k) => neighbors.includes(k)).length, 0)
    return Float32Array.from([
      w[i] / sx,
      d / 4,
      neighbors.filter((j) => degree[j] === 1).length / 3,
      neighbors.reduce((s, j) => s + degree[j], 0) / d / 5,
      central[i] / 5,
      Math.max(...dist[i]) / 9,
      shared / d,
      n / 20,
      g.edges.length / n,
      inc[i].reduce((s, k) => s + dh[k], 0) / d / 40,
      i / (n - 1) - 0.5,
      dist[a][i] / diameter,
      dist[b][i] / diameter,
      dist[side][i] / diameter,
      dist[other][i] / diameter,
      ...modes[i],
    ])
  })
}

type Matrix = Float32Array[]
const dim = 128

// GELU with an error-function approximation, matching the PyTorch checkpoint.
function gelu(x: number) {
  const u = Math.abs(x) / Math.SQRT2,
    t = 1 / (1 + 0.3275911 * u)
  const erf =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-u * u)
  return x * 0.5 * (1 + Math.sign(x) * erf)
}
function residual(x: Matrix, y: Matrix) {
  for (let i = 0; i < x.length; i++) for (let j = 0; j < dim; j++) x[i][j] += y[i][j]
}
function attention(qkv: Matrix, dist: number[][], bias: Float32Array) {
  const logits = new Float64Array(qkv.length)
  return qkv.map((q, i) => {
    const context = new Float32Array(dim)
    for (let h = 0; h < 4; h++) {
      const start = h * 32
      let largest = -Infinity,
        total = 0
      for (let j = 0; j < qkv.length; j++) {
        let dot = 0
        for (let k = start; k < start + 32; k++) dot += q[k] * qkv[j][dim + k]
        logits[j] = dot / Math.sqrt(32) + bias[Math.min(7, dist[i][j]) * 4 + h]
        largest = Math.max(largest, logits[j])
      }
      for (let j = 0; j < qkv.length; j++) total += logits[j] = Math.exp(logits[j] - largest)
      for (let j = 0; j < qkv.length; j++) {
        const factor = logits[j] / total
        for (let k = start; k < start + 32; k++) context[k] += qkv[j][2 * dim + k] * factor
      }
    }
    return context
  })
}

// FP32 tensors in state_dict order. All offsets are local to one forward pass.
export function predictCenters(g: LayoutGraph, weights: Float32Array) {
  if (weights.length !== 500000) throw new Error('Invalid ER coordinate weights')
  let offset = 0
  function take(size: number) {
    const start = offset
    offset += size
    return weights.subarray(start, offset)
  }
  function norm(x: Matrix) {
    const scale = take(dim),
      bias = take(dim)
    return x.map((row) => {
      let mean = 0,
        variance = 0
      for (let i = 0; i < dim; i++) mean += row[i]
      mean /= dim
      for (let i = 0; i < dim; i++) variance += (row[i] - mean) ** 2
      const inv = 1 / Math.sqrt(variance / dim + 1e-5)
      return row.map((v, i) => (v - mean) * inv * scale[i] + bias[i])
    })
  }
  function linear(x: Matrix, out: number, activate = false, withBias = true) {
    const width = x[0].length,
      w = take(width * out),
      bias = withBias ? take(out) : new Float32Array(out)
    return x.map((row) => {
      const result = new Float32Array(out)
      for (let i = 0; i < out; i++) {
        let dot = bias[i]
        const start = i * width
        for (let k = 0; k < width; k++) dot += row[k] * w[start + k]
        result[i] = activate ? gelu(dot) : dot
      }
      return result
    })
  }
  const x = linear(encode(g), dim)
  for (let l = 0; l < 3; l++) {
    const hidden = norm(x)
    const joined = hidden.map((v, i) => {
      const z = new Float32Array(2 * dim)
      z.set(v)
      for (const j of g.adj[i]) for (let k = 0; k < dim; k++) z[dim + k] += hidden[j][k] / g.degree[i]
      return z
    })
    residual(x, linear(joined, dim, true))
  }
  const bias = take(8 * 4)
  for (let l = 0; l < 3; l++) {
    const qkv = linear(norm(x), 3 * dim)
    residual(x, linear(attention(qkv, g.dist, bias), dim))
    residual(x, linear(linear(norm(x), 2 * dim, true), dim))
  }
  const y = linear(norm(x), 2, false, false)
  const cx = y.reduce((s, v) => s + v[0], 0) / g.n,
    cy = y.reduce((s, v) => s + v[1], 0) / g.n
  if (!Number.isFinite(cx + cy)) throw new Error('Invalid ER center prediction')
  return y.map((v) => [v[0] - cx, v[1] - cy])
}
