import assert from 'node:assert/strict'
import { ROLE_ALIASES } from '../../src/utils/sqlRelationRules.ts'
import { type RoleModel, roleFeatures, rolePredictor, roleText } from '../../src/utils/sqlRoleModel.ts'
import { nonRoles, roleSamples } from './roleSamples.ts'

export const labels = ['', ...Object.keys(ROLE_ALIASES)]
assert.deepEqual(Object.keys(roleSamples).sort(), labels.slice(1).sort())

export const shuffleSeed = 128
export const epochs = 60

/** Keep human-readable seeds separate from their synthetic variants for grouped evaluation. */
export function roleDataset(exclude: (normalized: string) => boolean = () => false) {
  const samples = new Map<string, number>()
  const seeds = new Map<string, number>()
  function add(raw: string, label: number, seed = false) {
    const text = roleText(raw)
    if (exclude(text)) return
    if (samples.has(text)) assert.equal(samples.get(text), label, text)
    samples.set(text, label)
    if (seed) seeds.set(text, label)
  }
  for (const name of nonRoles) add(name, 0, true)
  for (const [verb, aliases] of Object.entries(ROLE_ALIASES)) {
    const label = labels.indexOf(verb)
    for (const term of (aliases + ' ' + roleSamples[verb]).split(' ')) {
      // Hold out the entire family before augmentation, even if a generated
      // spelling would no longer match the exclusion (e.g. after normalization).
      if (exclude(roleText(term))) continue
      add(term, label, true)
      if (/^[a-z_]+$/.test(term)) {
        add('primary_' + term, label)
        add(term + '_user', label)
      } else {
        add('原' + term, label)
        add('本次' + term, label)
        // Teach the action independently of the particular person suffix.
        const stem = /^([\u4e00-\u9fff]{2})(?:人|者|员|方|用户|员工)$/.exec(term)?.[1]
        if (stem) for (const tail of ['职员', '专员', '操作人', '职工']) add(stem + tail, label)
      }
    }
  }
  return { seeds, samples }
}

export function fitRoles(samples: ReadonlyMap<string, number>): RoleModel {
  // Sparse multiclass softmax regression. Fixed shuffle seed makes the exported file reproducible.
  const matrix = new Map<string, Float64Array>()
  const data = [...samples].map(([text, label]) => {
    const rows = roleFeatures(text).map(key => {
      const row = matrix.get(key) ?? new Float64Array(labels.length)
      matrix.set(key, row)
      return row
    })
    return { rows, label }
  })
  let seed = shuffleSeed
  const logits = new Float64Array(labels.length)
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = data.length - 1; i > 0; i--) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const j = seed % (i + 1)
      ;[data[i], data[j]] = [data[j], data[i]]
    }
    const rate = 0.35 / (1 + epoch * 0.04)
    for (const { rows, label } of data) {
      logits.fill(0)
      for (const row of rows) for (let i = 0; i < row.length; i++) logits[i] += row[i]
      let total = 0
      for (let i = 0; i < logits.length; i++) total += logits[i] = Math.exp(logits[i])
      for (const row of rows) for (let i = 0; i < row.length; i++) {
        row[i] += rate * (Number(i === label) - logits[i] / total - 0.0005 * row[i])
      }
    }
  }
  const model: RoleModel = { version: 1, labels, weights: {} }
  for (const [key, row] of matrix) {
    const entries = []
    // Subtracting a common offset leaves the class ordering and logit gaps unchanged.
    const common = row.slice().sort()[Math.floor(row.length / 2)]
    for (let i = 0; i < row.length; i++) {
      const value = Math.round((row[i] - common) * 100)
      if (Math.abs(value) >= 12) entries.push(i, value)
    }
    if (entries.length) model.weights[key] = entries
  }
  rolePredictor(model)
  return model
}
