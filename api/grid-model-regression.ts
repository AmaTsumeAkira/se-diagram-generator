import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gridSample } from '../scripts/train/gridSamples.ts'
import type { DiagramConfig } from '../src/types/diagram.ts'
import { gridChenLayout } from '../src/utils/erCompactLayout.ts'
import { configToERState } from '../src/utils/erEditor.ts'
import { layoutErWithElk } from '../src/utils/erElkLayout.ts'
import { beatsBaseline, gridRanker } from '../src/utils/erGridRank.ts'
import { buildGraph } from '../src/utils/erHybrid/graph.ts'
import { refineHybrid } from '../src/utils/erHybrid/index.ts'
import { predictCenters } from '../src/utils/erHybrid/predict.ts'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import weights from '../src/models/grid.json'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { schema } from './sql-layout-cases.ts'

const sql = readFileSync(new URL('../docs/fixtures/er-local-model.sql', import.meta.url), 'utf8')
const fixture = parseDiagram(JSON.stringify(sqlToERConfig(parseSql(sql), { mergeManyToMany: false })))
const rule = gridChenLayout(fixture)!
const rank = gridRanker(weights)
const optimized = gridChenLayout(fixture, false, rank)!
assert.equal(rule.edges.length, 10)
assert.equal(optimized.edges.length, 10)
assert.ok(beatsBaseline(measureErLayout(optimized), measureErLayout(rule)))
for (const invalid of [[], [1, 2, 3], [1, 2, 3, 4, NaN, 5], [1, 2, 3, 4, 5, Infinity],
  new Array<number>(6), Array<number>(6).fill(Number.MAX_VALUE)]) {
  assert.deepEqual(gridChenLayout(fixture, false, gridRanker(invalid)), rule)
}
assert.deepEqual(gridChenLayout(fixture, false, () => { throw new Error('ranking unavailable') }), rule)

const semantics = ({ edges }: DiagramConfig) => edges.map(e =>
  [e.id, e.source, e.target, e.data?.sourceCard, e.data?.targetCard, e.data?.sourceRole, e.data?.targetRole])

// PyTorch reference in canonical degree/ID order. The API should select the guided
// candidate without changing the relationships or reusing a port.
const cyclic = gridSample(451039711)
const graph = buildGraph(cyclic)!
const binary = readFileSync(new URL('../src/models/er-xy-v1.bin', import.meta.url))
const coordinates = new Float32Array(binary.buffer, binary.byteOffset, binary.byteLength / 4)
const xy = predictCenters(graph, coordinates)
assert.ok(Math.abs(xy[0][0] - 0.12138146) < 1e-4 && Math.abs(xy[0][1] - 0.02176756) < 1e-4)
const originalGrid = gridChenLayout(cyclic, false, rank)!
const guided = await layoutErWithElk(cyclic.nodes, cyclic.edges)
const quality = measureErLayout(guided)
assert.deepEqual(semantics(guided), semantics(originalGrid))
assert.ok(beatsBaseline(quality, measureErLayout(originalGrid)))
assert.equal(quality.bends, 2)
assert.equal(quality.portCongestion, 0)
console.log('PASS hybrid coordinate inference and guarded ER layout')

// A K3,3 core with a loop and two distinct foreign keys on one pair.
// Only the coordinate predictor sees a simple graph.
const shared = schema('多路径', 'shared', '共享邻居与自引用', 9, [
  [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 5], [3, 5], [4, 5],
  [2, 6], [6, 7], [4, 8], [7, 7, 'parent_id'], [3, 5, 'review_id', true],
])
const multi = parseDiagram(JSON.stringify(sqlToERConfig(parseSql(shared.sql), { mergeManyToMany: false })))
assert.equal(buildGraph(multi)?.m, 12)
const routed = await refineHybrid(multi, undefined, async () => coordinates)
assert.ok(routed)
const relationships = (input: DiagramConfig) => configToERState(input).relationships.map(r =>
  [r.diamondId, r.label, r.source, r.target, r.sourceCard, r.targetCard, r.sourceRole, r.targetRole])
assert.equal(routed.edges.length, shared.endpoints.length)
assert.deepEqual(relationships(routed), relationships(multi))
const multiQuality = measureErLayout(routed)
assert.equal(multiQuality.violations + multiQuality.sharedLength + multiQuality.portCongestion, 0)
assert.equal(multiQuality.crossings, 1)
console.log('PASS hybrid layout with shared neighbors, self-reference and parallel foreign keys')

const total = 180
const shortest = gridRanker([0, 0, 0, 1, 0, 0])
let eligible = 0, improved = 0, beforeBends = 0, afterBends = 0, beforeLength = 0, afterLength = 0
let modelWins = 0, shortestWins = 0, straightWins = 0, beforeCrossings = 0, afterCrossings = 0
let modelAttempts = 0, shortestAttempts = 0
// Different seeds from trainGrid. Compare the first valid rule placement and
// the chosen layout for the same graph, including all cases the model skips.
for (let i = 1; i <= total; i++) {
  const input = gridSample(i * 11939 + 4231)
  const original = JSON.stringify(input)
  let baseline: DiagramConfig | undefined
  let alternative: DiagramConfig | undefined
  let rankCalls = 0, shortestCalls = 0
  const result = gridChenLayout(input, false, (first, choice, candidates, place) => {
    baseline = first
    // Same proposals, geometry filters and placement budget. Only the
    // ranking coefficients differ. Keep assertions outside the fallback.
    const options = [...candidates]
    alternative = shortest(first, choice, options, c => { shortestCalls++; return place(c) }) ?? first
    return rank(first, choice, options, c => { rankCalls++; return place(c) })
  })
  assert.equal(JSON.stringify(input), original)
  if (!result) continue
  assert.ok(baseline && alternative)
  eligible++
  const before = measureErLayout(baseline), after = measureErLayout(result)
  const budget = before.bends || before.crossings ? 4 : 1
  assert.ok(rankCalls <= budget && shortestCalls <= budget)
  modelAttempts += rankCalls
  shortestAttempts += shortestCalls
  const control = measureErLayout(alternative)
  if (after.cost < control.cost) modelWins++
  if (after.cost > control.cost) shortestWins++
  assert.deepEqual(semantics(result), semantics(baseline))
  if (result !== baseline) {
    assert.ok(beatsBaseline(after, before), 'sample ' + i)
    improved++
    if (budget === 1) straightWins++
  }
  beforeCrossings += before.crossings
  afterCrossings += after.crossings
  beforeBends += before.bends
  afterBends += after.bends
  beforeLength += before.length
  afterLength += after.length
}
assert.ok(eligible >= 160 && improved > 90 && straightWins > 15)
assert.ok(afterBends <= beforeBends && afterCrossings <= beforeCrossings && afterLength < beforeLength)
assert.ok(modelWins > shortestWins)
console.log('PASS grid ranking with fallback', { total, eligible, improved, straightWins, beforeBends, afterBends,
  beforeCrossings, afterCrossings, beforeLength, afterLength, modelWins, shortestWins, modelAttempts, shortestAttempts })
