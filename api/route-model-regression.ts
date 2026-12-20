import assert from 'node:assert/strict'
import { heldFamilies, routeCost, routeSample } from '../scripts/train/routeSamples.ts'
import weights from '../src/models/routes.json'
import { routeRanker, safeRoute } from '../src/utils/erRouteRank.ts'

for (const value of [null, [1, 2], Array(9).fill(0), [NaN, ...weights.slice(1)], [-1, ...weights.slice(1)]])
  assert.equal(routeRanker(value), undefined)
const rank = routeRanker(weights)
assert.ok(rank)
let changed = 0,
  eligible = 0,
  same = 0,
  total = 0
// Never train on these two topologies. The ordering model only refines
// complete route sets and must keep the baseline if a guard rejects a change.
for (const family of heldFamilies)
  for (let i = 1; i <= 20; i++) {
    const { choices, baseline, selected } = routeSample(family, i * 104729 + 6151, rank)
    total++
    if (!choices.length) continue
    const base = choices[baseline]
    if (!base?.length) {
      assert.equal(selected, baseline)
      continue
    }
    eligible++
    if (selected === baseline) {
      same++
      continue
    }
    const picked = choices[selected]
    assert.ok(safeRoute(picked, base))
    assert.ok(routeCost(picked) < routeCost(base))
    changed++
  }
assert.ok(eligible > 0)
console.log('PASS held-out route families and fallback', { total, eligible, changed, same })
