/** Full render and JSON round trip, including layouts outside the grid ranker's domain.
 * Run outside the HTTP pool to measure geometry independently of machine-specific timeouts. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { render } from '../../api/engine.ts'
import { parseDiagram } from '../../src/utils/configSerialize.ts'
import { gridChenLayout } from '../../src/utils/erCompactLayout.ts'
import { layoutErWithElk } from '../../src/utils/erElkLayout.ts'
import { measureErLayout } from '../../src/utils/erLayoutQuality.ts'
import { gridDigest, samples } from './gridHoldout.ts'

const list = [...samples()]
const sha256 = createHash('sha256').update(list.map(item => item.sql + '\n').join('')).digest('hex')
assert.equal(sha256, gridDigest)
const counts = { compact: 0, grid: 0, elk: 0 }
const rows = []
for (const [index, { motif, sql, graph }] of list.entries()) {
  const n = graph.length
  const r = graph.reduce((sum, links) => sum + links.size, 0) / 2
  const started = performance.now()
  let strategy: keyof typeof counts = 'compact'
  const output = await render({ type: 'er', sql, format: 'json' }, async ({ nodes, edges }) => {
    // This indicates grid eligibility at the start of the search, not which variant wins.
    strategy = gridChenLayout({ nodes, edges }) ? 'grid' : 'elk'
    return layoutErWithElk(nodes, edges)
  })
  const config = parseDiagram(JSON.stringify(JSON.parse(output.data.toString()).er))
  const quality = measureErLayout(config)
  assert.equal(config.nodes.filter(node => node.type === 'erEntity').length, n, String(index))
  assert.equal(config.nodes.filter(node => node.type === 'erDiamond').length, r, String(index))
  assert.equal(config.edges.length, r, String(index))
  assert.equal(quality.violations, 0, String(index))
  counts[strategy]++
  rows.push({ index, motif, n, r, ms: performance.now() - started, strategy, ...quality })
  if (rows.length % 42 === 0) console.error(`${rows.length}/${list.length} · ${motif}`)
}
console.log(JSON.stringify({ sha256, total: rows.length, counts,
  relations: rows.reduce((sum, row) => sum + row.r, 0),
  violations: rows.reduce((sum, row) => sum + row.violations, 0),
  rows: process.argv.includes('--details') ? rows : undefined }, null, 2))
