import assert from 'node:assert/strict'
import { sha256 } from './archive.ts'
import { routeSample, trainFamilies, routeCost } from './routeSamples.ts'

const generated = 560,
  epochs = 160,
  seedFactor = 72893
const pairs: number[][] = []
let graphs = 0
for (let i = 1; i <= generated; i++) {
  const sample = routeSample(trainFamilies[i % trainFamilies.length], i * seedFactor)
  const choices = [...new Map(sample.choices.filter(xs => xs.length).map(xs => [xs.join(), xs])).values()]
  if (choices.length > 1) graphs++
  choices.sort((a, b) => routeCost(a) - routeCost(b))
  for (let j = 0; j < choices.length; j++)
    for (const other of choices.slice(j + 1)) {
      const a = choices[j]
      if (routeCost(other) - routeCost(a) > 1) pairs.push(other.map((v, k) => v - a[k]))
    }
}
assert.ok(pairs.length > 200)
const scale = pairs[0].map((_, j) => Math.sqrt(pairs.reduce((s, x) => s + x[j] ** 2, 0) / pairs.length) || 1)
const xs = pairs.map(x => x.map((v, i) => v / scale[i]))
const w = scale.map(() => 0)
for (let epoch = 0; epoch < epochs; epoch++) {
  const grad = w.map(() => 0)
  for (const x of xs) {
    const error = 1 / (1 + Math.exp(x.reduce((s, v, i) => s + v * w[i], 0)))
    for (let i = 0; i < w.length; i++) grad[i] += error * x[i]
  }
  for (let i = 0; i < w.length; i++) w[i] = Math.max(0, w[i] + 0.7 * (grad[i] / xs.length - 0.009 * w[i]))
}
const weights = w.map((v, i) => Number((v / scale[i]).toFixed(6)))
export const routes = {
  content: JSON.stringify(weights) + '\n',
  training: {
    algorithm: 'nonnegative-pairwise-logistic',
    generated,
    epochs,
    seedFactor,
    graphs,
    families: trainFamilies,
    features: weights.length,
    pairs: pairs.length,
    datasetSha256: sha256(JSON.stringify(pairs)),
  },
}
