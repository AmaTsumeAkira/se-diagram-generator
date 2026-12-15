import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { layoutErWithElk } from '../src/utils/erElkLayout.ts'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { normalizeErRelations } from '../src/utils/erRelationNormalize.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { erSystemJson } from '../src/data/mockData.ts'
import { hasCenteredAnchors } from '../src/utils/erRouting.ts'
import { resolveRelationLabel } from '../src/utils/sqlNaming.ts'
import { erSvg } from '../src/utils/svgExport.ts'
import { estimateEntityWidth } from '../src/utils/erLayout.ts'

const sql = await readFile(new URL('../docs/fixtures/er-routing-stress.sql', import.meta.url), 'utf8')
assert.equal(resolveRelationLabel('recipient_id', 'employees'), '接收')
assert.equal(resolveRelationLabel('employee_id', 'employees'), '关联', 'An ordinary FK does not imply ownership')
const topologySql = {
  chain: 'CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id)); CREATE TABLE c (id INT PRIMARY KEY, b_id INT REFERENCES b(id)); CREATE TABLE d (id INT PRIMARY KEY, c_id INT REFERENCES c(id));',
  cycle: 'CREATE TABLE a (id INT PRIMARY KEY, c_id INT REFERENCES c(id)); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id)); CREATE TABLE c (id INT PRIMARY KEY, b_id INT REFERENCES b(id));',
  multiHub: 'CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY); CREATE TABLE c (id INT PRIMARY KEY, a_id INT REFERENCES a(id), b_id INT REFERENCES b(id)); CREATE TABLE d (id INT PRIMARY KEY, a_id INT REFERENCES a(id), b_id INT REFERENCES b(id)); CREATE TABLE e (id INT PRIMARY KEY, c_id INT REFERENCES c(id), d_id INT REFERENCES d(id));',
  junction: 'CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY); CREATE TABLE ab (a_id INT REFERENCES a(id), b_id INT REFERENCES b(id), PRIMARY KEY(a_id,b_id)); CREATE TABLE isolated (id INT PRIMARY KEY);',
}
const fixtures: [string, string][] = [['default', erSystemJson], ['SQL stress', JSON.stringify(sqlToERConfig(parseSql(sql)))],
  ...Object.entries(topologySql).map(([name, source]): [string, string] => [name, JSON.stringify(sqlToERConfig(parseSql(source)))])]
for (const [name, input] of fixtures) {
  const config = parseDiagram(input)
  const original = JSON.stringify(config)
  const result = await layoutErWithElk(config.nodes, config.edges)
  assert.equal(JSON.stringify(config), original, 'Candidate search must not mutate stored configs or undo history')
  assert.equal(measureErLayout(result).violations, 0, `${name}: no node overlaps or paths through other nodes`)
  if (name === 'SQL stress') {
    assert.equal(measureErLayout(result).indirectRelations, 0, 'All four ordinary links can be straight in this topology')
    const self = result.edges.find((edge) => edge.source === edge.target)!
    assert.equal(self.data?.sourceRole, '上级')
    assert.equal(self.data?.targetRole, '下属')
    assert.equal(self.data?.sourceCard, '1', 'Role labels must not alter cardinalities')
    const svg = erSvg(result.nodes, result.edges)
    assert.ok(svg.includes('1 上级') && svg.includes('N 下属'), 'Both roles must be visible')

    assert.ok(measureErLayout(result).sharedLength <= 24, 'Parallel foreign keys may share a short midpoint stub, never a long trunk')
    assert.equal(measureErLayout(result).crossings, 0, 'Self-reference must not introduce a crossing in this fixture')
  }
  assert.equal(result.nodes.length, config.nodes.length)
  assert.equal(result.edges.length, config.nodes.filter((node) => node.type === 'erDiamond').length)
  assert.equal(normalizeErRelations(result).nodes.length, result.nodes.length, 'Imported layout must not create duplicate diamonds')
  const boxOf = (id: string) => {
    const node = result.nodes.find((item) => item.id === id)!
    return { id, x: Number(node.data.x), y: Number(node.data.y), w: estimateEntityWidth(String(node.data.label), Number(node.data.fontSize) || 14), h: 44 }
  }
  for (const edge of result.edges) {
    const line = edge.data!.line as number[][]
    if (edge.source === edge.target) assert.ok(Math.hypot(line[0][0] - line[line.length - 1][0], line[0][1] - line[line.length - 1][1]) > 1, 'Self references must use distinct midpoint ports')
    assert.ok(hasCenteredAnchors(line, boxOf(edge.source), boxOf(edge.target)), `${name}: ${edge.id} ports must be centered`)
    for (let i = 1; i < line.length; i++) assert.ok(line[i][0] === line[i - 1][0] || line[i][1] === line[i - 1][1], `${name}: orthogonal path`)
    const a = edge.data!.sourceCardAt as { x: number; y: number }
    const b = edge.data!.targetCardAt as { x: number; y: number }
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(b.x) && Number.isFinite(b.y))
  }
  console.log(`PASS ELK ${name}: ${result.edges.length} relationships, midpoint ports, orthogonal lines, cardinalities and round-trip normalization`)
}
