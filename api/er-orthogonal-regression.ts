import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { erSystemJson } from '../src/data/mockData.ts'
import zh from '../src/i18n/zh.ts'
import { parseDiagram } from '../src/utils/configSerialize.ts'
import { erScene } from '../src/utils/erScene.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'

const sqlDiagram = (sql: string) => parseDiagram(JSON.stringify(sqlToERConfig(parseSql(sql))))
const fixtures = {
  employee: parseDiagram(erSystemJson),
  example: sqlDiagram(zh.editor.sqlExample),
  stress: sqlDiagram(await readFile(new URL('../docs/fixtures/er-routing-stress.sql', import.meta.url), 'utf8')),
  dense: parseDiagram(JSON.stringify({
    nodes: [{ id: 't', type: 'erEntity', fields: Array.from({ length: 42 }, (_, i) =>
      ({ name: 'attribute_' + i, type: 'VARCHAR(255)', pk: i === 0, fk: i === 1 })) }],
    edges: [],
  })),
}

for (const [name, config] of Object.entries(fixtures)) {
  const fields = config.nodes.flatMap(n => n.data.fields ?? [])
  const relationships = config.nodes.filter(n => n.type === 'erDiamond').length
  for (const notation of ['chen', 'entity', 'attribute', 'table'] as const) {
    const { paths, boxes } = erScene(config, notation)
    const title = name + ' / ' + notation
    assert.equal(paths.length, relationships + (notation === 'attribute' ? fields.length : 0), title)
    for (const points of paths) {
      assert.ok(points.length >= 2)
      for (const [i, b] of points.slice(1).entries()) {
        const a = points[i]
        assert.ok([a.x, a.y, b.x, b.y].every(Number.isFinite), title)
        assert.ok(a.x === b.x || a.y === b.y, `${title}: diagonal segment ${JSON.stringify([a, b])}`)
      }
    }
    if (name === 'stress' && notation !== 'chen') {
      const ports = paths.slice(-relationships).flatMap(line => [line[0], line.at(-1)!])
      assert.equal(new Set(ports.map(p => [p.x, p.y].join(','))).size, relationships * 2,
        title + ': the self-reference and parallel keys must use independent ports')
    }
    if (notation !== 'attribute') continue
    const ellipses = boxes.filter(b => b.kind === 'ellipse')
    assert.equal(ellipses.length, fields.length)
    assert.equal(ellipses.filter(b => b.dashed).length, fields.filter(f => f.fk).length)
    assert.equal(boxes.filter(b => b.underline).length, fields.filter(f => f.pk).length)
    const shapes = boxes.filter(b => b.kind === 'ellipse' || b.kind === 'diamond' || b.kind === 'rectangle' && b.nodeId)
    for (const [i, a] of shapes.entries()) {
      for (const b of shapes.slice(i + 1)) {
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
          `${title}: overlapping ${a.kind} and ${b.kind}`)
      }
    }
  }
  console.log('PASS every segment orthogonal in all four ER notations, including field links', name)
}
