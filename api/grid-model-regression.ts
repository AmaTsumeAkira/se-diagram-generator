import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gridSample } from '../scripts/train/gridSamples.ts'
import type { DiagramConfig } from '../src/types/diagram.ts'
import { gridChenLayout } from '../src/utils/erCompactLayout.ts'
import { beatsBaseline, gridRanker } from '../src/utils/erGridRank.ts'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import weights from '../src/models/grid.json'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'

const sql = readFileSync(new URL('../docs/fixtures/er-local-model.sql', import.meta.url), 'utf8')
const fixture = parseDiagram(JSON.stringify(sqlToERConfig(parseSql(sql), { mergeManyToMany: false })))
const rule = gridChenLayout(fixture)!
const rank = gridRanker(weights)
const optimized = gridChenLayout(fixture, false, rank)!
assert.equal(rule.edges.length, 10)
assert.equal(optimized.edges.length, 10)
assert.ok(beatsBaseline(measureErLayout(optimized), measureErLayout(rule)))
for (const invalid of [[], [1, 2, 3], [1, 2, 3, 4, NaN, 5], [1, 2, 3, 4, 5, Infinity]]) {
  assert.deepEqual(gridChenLayout(fixture, false, gridRanker(invalid)), rule)
}
assert.deepEqual(gridChenLayout(fixture, false, () => { throw new Error('ranking unavailable') }), rule)

const semantics = ({ edges }: DiagramConfig) => edges.map(e =>
  [e.id, e.source, e.target, e.data?.sourceCard, e.data?.targetCard, e.data?.sourceRole, e.data?.targetRole])
const total = 180
let eligible = 0, improved = 0, beforeBends = 0, afterBends = 0, beforeLength = 0, afterLength = 0
// Different seeds from trainGrid. Compare the first valid rule placement and
// the chosen layout for the same graph, including all cases the model skips.
for (let i = 1; i <= total; i++) {
  const input = gridSample(i * 11939 + 4231)
  const original = JSON.stringify(input)
  let baseline: DiagramConfig | undefined
  const result = gridChenLayout(input, false, (first, ...rest) => {
    baseline = first
    return rank(first, ...rest)
  })
  assert.equal(JSON.stringify(input), original)
  if (!result) continue
  assert.ok(baseline)
  eligible++
  const before = measureErLayout(baseline), after = measureErLayout(result)
  assert.deepEqual(semantics(result), semantics(baseline))
  if (result !== baseline) {
    assert.ok(beatsBaseline(after, before), 'sample ' + i)
    improved++
  }
  beforeBends += before.bends
  afterBends += after.bends
  beforeLength += before.length
  afterLength += after.length
}
assert.ok(eligible >= 160 && improved > 50)
assert.ok(afterBends <= beforeBends && afterLength < beforeLength)
console.log('PASS grid ranking with fallback', { total, eligible, improved, beforeBends, afterBends, beforeLength, afterLength })
