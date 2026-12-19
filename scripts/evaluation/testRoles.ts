/** Evaluate frozen checkpoints. Do not import these fixtures from training or use the scores to tune thresholds. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { roleDataset } from '../train/roleTraining.ts'
import { roleText, roleFeatures, type RolePredictor } from '../../src/utils/sqlRoleModel.ts'
import type * as Sql from '../../src/utils/sqlParser.ts'

interface Case {
  domain: string
  family: string
  table: string
  column: string
  comment: string
  accept: string[]
}

function read(path: string) { return readFileSync(path, 'utf8') }
function sha(text: string) { return createHash('sha256').update(text).digest('hex') }

const raw = read('scripts/evaluation/fixtures/locked.json')
assert.equal(sha(raw), 'a0968a9e213d70e7ca8626583cb1868b35c32b64f492d48e23f23620df7b683a')
const cases: Case[] = JSON.parse(raw)
assert.equal(cases.length, 229)
assert.equal(new Set(cases.map(c => JSON.stringify([c.column, c.comment]))).size, cases.length)
const { samples } = roleDataset()
const vocabulary = new Set([...samples.keys()].flatMap(roleFeatures))

function overlap(c: Case) {
  const inputs = [roleText(c.column), roleText(c.comment)].filter(Boolean)
  if (inputs.some(text => samples.has(text))) return 'exactInput'
  if (inputs.some(text => roleFeatures(text).some(f => vocabulary.has(f)))) return 'featureOnly'
  return 'noFeature'
}
function sqlFor(c: Case) {
  return 'CREATE TABLE users (id INT PRIMARY KEY); CREATE TABLE `' + c.table + '` (id INT PRIMARY KEY, `' +
    c.column + '` INT' + (c.comment ? " COMMENT '" + c.comment.replaceAll("'", "''") + "'" : '') +
    ', FOREIGN KEY (`' + c.column + '`) REFERENCES users(id));'
}

async function load(directory: string) {
  const source = (name: string) => resolve(directory, 'src', name)
  const sql: typeof Sql = await import(pathToFileURL(source('utils/sqlParser.ts')).href)
  const { rolePredictor } = await import(pathToFileURL(source('utils/sqlRoleModel.ts')).href)
  const weights = read(source('models/roles.json'))
  const predict: RolePredictor = rolePredictor(JSON.parse(weights))
  const results = cases.map(c => {
    const input = sql.parseSql(sqlFor(c))
    assert.deepEqual(input.errors, [])
    assert.equal(input.tables.length, 2)
    function label(predictRole?: RolePredictor) {
      const relationships = sql.sqlToERConfig(input, { mergeManyToMany: false, predictRole }).relationships
      assert.equal(relationships.length, 1)
      const relation = relationships[0]
      assert.equal(relation.sourceTable, 'users')
      assert.equal(relation.targetTable, c.table)
      assert.equal(relation.sourceCardinality, '1')
      assert.equal(relation.targetCardinality, 'N')
      assert.ok(relation.label)
      return relation.label
    }
    return { rules: label(), pipeline: label(predict), direct: predict(c.column, c.comment) ?? '关联' }
  })
  return { weightHash: sha(weights), results }
}

function outcome(c: Case, output: string) {
  if (output === '关联') return c.accept.length ? 'abstained' : 'rejected'
  if (!c.accept.length) return 'falsePositive'
  return c.accept.includes(output) ? 'correct' : 'wrong'
}

const current = await load(process.env.CHECKPOINT ?? '.')
const compare = process.argv.indexOf('--baseline')
const prior = compare >= 0 ? await load(process.argv[compare + 1]) : null
const rows = cases.map((item, index) => {
  const out = current.results[index]
  return { ...item, overlap: overlap(item), outputs: {
    ...(prior ? { prior: prior.results[index].pipeline, priorRules: prior.results[index].rules } : {}),
    ...out,
  } as Record<string, string> }
})
function score(input: typeof rows) {
  const scores: Record<string, object> = {}
  for (const mode of Object.keys(rows[0].outputs)) {
    const count = { correct: 0, wrong: 0, abstained: 0, rejected: 0, falsePositive: 0, gained: 0, lost: 0 }
    for (const c of input) {
      const result = outcome(c, c.outputs[mode])
      count[result]++
      const good = (r: string) => r === 'correct' || r === 'rejected'
      const now = good(outcome(c, c.outputs.pipeline))
      if (!good(result) && now) count.gained++
      if (good(result) && !now) count.lost++
    }
    scores[mode] = count
  }
  return { n: input.length, ...scores }
}
function group(by: 'domain' | 'overlap' | 'family') {
  return Object.fromEntries([...new Set(rows.map(c => c[by]))].map(key => [key, score(rows.filter(c => c[by] === key))]))
}
console.log(JSON.stringify({
  fixtureHash: sha(raw), weightHash: current.weightHash, priorWeightHash: prior?.weightHash,
  all: score(rows), byOverlap: group('overlap'), byDomain: group('domain'), byFamily: group('family'),
  withoutComment: score(rows.filter(c => !c.comment)), cases: process.argv.includes('--details') ? rows : undefined,
}, null, 2))
