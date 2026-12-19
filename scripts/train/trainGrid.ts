import assert from 'node:assert/strict'
import { sha256 } from './archive.ts'
import { gridChenLayout } from '../../src/utils/erCompactLayout.ts'
import { measureErLayout } from '../../src/utils/erLayoutQuality.ts'
import { gridFeatures } from '../../src/utils/erGridRank.ts'
import { gridSample } from './gridSamples.ts'

// Each pair points from the better to the worse layout of the SAME graph.
// Labels come from fully placed and validated drawings, never from the beam score.
const pairs: number[][] = []
let graphs = 0
const generated = 360
const seedFactor = 7919
const epochs = 350
for (let seed = 1; seed <= generated; seed++) {
  const diagram = gridSample(seedFactor * seed)
  gridChenLayout(diagram, false, (baseline, first, choices, place) => {
    const rows = [{ x: gridFeatures(first), cost: measureErLayout(baseline).cost }]
    const distinct = new Set([rows[0].x.join()])
    for (const candidate of choices) {
      const x = gridFeatures(candidate)
      if (distinct.has(x.join())) continue
      const layout = place(candidate)
      if (!layout) continue
      const q = measureErLayout(layout)
      if (q.violations) continue
      distinct.add(x.join())
      rows.push({ x, cost: q.cost })
    }
    if (rows.length > 1) graphs++
    rows.sort((a, b) => a.cost - b.cost)
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      if (rows[j].cost - rows[i].cost > 1) pairs.push(rows[j].x.map((v, k) => v - rows[i].x[k]))
    }
    return baseline
  })
}
assert.ok(pairs.length > 100)
// Pairwise logistic ranking, RMS-scaled inputs, L2 penalty. Fold scaling into deployed weights.
const scale = pairs[0].map((_, j) => Math.sqrt(pairs.reduce((s, x) => s + x[j] ** 2, 0) / pairs.length) || 1)
const xs = pairs.map(x => x.map((v, j) => v / scale[j]))
const w = scale.map(() => 0)
for (let epoch = 0; epoch < epochs; epoch++) {
  const grad = w.map(() => 0)
  for (const x of xs) {
    const error = 1 / (1 + Math.exp(x.reduce((s, v, i) => s + v * w[i], 0)))
    for (let i = 0; i < w.length; i++) grad[i] += error * x[i]
  }
  for (let i = 0; i < w.length; i++) w[i] += 0.8 * (grad[i] / xs.length - 0.002 * w[i])
}
const weights = w.map((v, i) => Number((v / scale[i]).toFixed(6)))
export const grid = {
  content: JSON.stringify(weights) + '\n',
  training: {
    algorithm: 'pairwise-logistic', seedFactor, epochs, generated, graphs, pairs: pairs.length,
    features: weights.length, datasetSha256: sha256(JSON.stringify(pairs)),
  },
}
