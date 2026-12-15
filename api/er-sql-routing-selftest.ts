import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { layoutErEntities, estimateEntityWidth } from '../src/utils/erLayout.ts'
import { routeRelations, hasCenteredAnchors, diamondOnPath } from '../src/utils/erRouting.ts'
import { renderSvg } from './engine.ts'

const parsed = parseSql(await readFile(new URL('../docs/fixtures/er-routing-stress.sql', import.meta.url), 'utf8'))
assert.deepEqual(parsed.errors, [])
assert.equal(parsed.tables.length, 7)
const config = sqlToERConfig(parsed)
assert.equal(config.relationships.length, 7)
const entities = config.nodes.filter((node) => node.type === 'erEntity')
const links = config.relationships.map((relation) => ({ source: `ent_${relation.sourceTable}`, target: `ent_${relation.targetTable}` }))
const positions = layoutErEntities(entities, links)
const boxes = entities.map((entity) => {
  const position = positions.find((item) => item.id === entity.id)!
  return { id: entity.id, x: position.x, y: position.y, w: estimateEntityWidth(entity.label), h: 44 }
})
const relations = config.relationships.map((relation) => ({ id: relation.id, label: relation.label,
  srcId: `ent_${relation.sourceTable}`, tgtId: `ent_${relation.targetTable}`,
  srcCard: relation.sourceCardinality, tgtCard: relation.targetCardinality }))
const routes = routeRelations(boxes, relations, { separateOverlaps: true, avoidDiamonds: true })
assert.equal(routes.length, relations.length)
for (const route of routes) {
  const relation = relations.find((item) => item.id === route.id)!
  assert.ok(hasCenteredAnchors(route.points, boxes.find((box) => box.id === relation.srcId)!, boxes.find((box) => box.id === relation.tgtId)!))
  const projected = diamondOnPath(route.points, route.diamond)
  assert.ok(Math.hypot(projected.x - route.diamond.x, projected.y - route.diamond.y) < 0.01)
}
const nodes = config.nodes.map((node) => ({ ...node, ...positions.find((position) => position.id === node.id) }))
const svg = await renderSvg({ type: 'er', nodes, edges: config.edges }, 'chen')
assert.ok(!svg.includes('NaN'))
if (process.env.ER_PREVIEW_PATH) await writeFile(process.env.ER_PREVIEW_PATH, svg)
console.log(`PASS SQL → ${entities.length} tables / ${routes.length} relations; centered ports, self-reference, parallel foreign keys, attached diamonds`)
