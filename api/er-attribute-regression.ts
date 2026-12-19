import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gridSample } from '../scripts/train/gridSamples.ts'
import { erSystemJson } from '../src/data/mockData.ts'
import type { DiagramConfig } from '../src/types/diagram.ts'
import { parseConfigPatch, parseDiagram, serializeDiagram } from '../src/utils/configSerialize.ts'
import { attributeStructure, hasAttributeMoves, moveAttribute, resetAttributeMoves } from '../src/utils/erAttributeMove.ts'
import { configToERState, erToJson, syncAttributeMoves } from '../src/utils/erEditor.ts'
import { fieldsToText } from '../src/utils/erFields.ts'
import type { ErBox, Point } from '../src/utils/erPrimitives.ts'
import { erScene, prepareAttributeScene } from '../src/utils/erScene.ts'
import { erSceneSvg, erSvg } from '../src/utils/erSvg.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { legacyPreset, staleEmployeeLayout } from './er-fixtures.ts'
import { sqlLayoutCases } from './sql-layout-cases.ts'

const current = parseDiagram(erSystemJson)
for (const config of [current, legacyPreset(), staleEmployeeLayout()]) {
  const original = structuredClone(config)
  const count = config.nodes.filter(n => n.type === 'erDiamond').length
  for (const notation of ['chen', 'entity', 'attribute', 'table'] as const) {
    const { paths, boxes } = erScene(config, notation)
    const group = boxes.filter(b => b.kind === 'rectangle' && b.dashed)
    assert.equal(group.length, 1)
    const [frame] = group
    const members = new Set(['ent_sysconfig', 'ent_token'])
    for (const box of boxes) {
      const id = box.kind === 'ellipse' ? box.drag?.id : box.kind === 'rectangle' ? box.nodeId : undefined
      if (!id) continue
      if (members.has(id)) {
        assert.ok(box.x > frame.x && box.y > frame.y && box.x + box.w < frame.x + frame.w && box.y + box.h < frame.y + frame.h, id)
      } else {
        assert.ok(box.x + box.w < frame.x || box.x > frame.x + frame.w || box.y + box.h < frame.y || box.y > frame.y + frame.h, id)
      }
    }
    if (notation === 'entity') {
      assert.equal(boxes.filter(b => b.kind === 'diamond').length, 0)
      assert.equal(paths.length, count)
      assert.ok(paths.every(p => p.length === 2))
    }
    assert.deepEqual(config, original)
  }
}

// Transform both endpoints into local shape coordinates. An endpoint on the
// boundary is expected. A segment crossing the interior of any shape is not.
function penetrates(a: Point, b: Point, box: ErBox) {
  const x = 2 * (a.x - box.x) / box.w - 1, y = 2 * (a.y - box.y) / box.h - 1
  const dx = 2 * (b.x - a.x) / box.w, dy = 2 * (b.y - a.y) / box.h
  const r = 1 - 1e-6
  if (box.kind === 'ellipse') {
    const t = Math.min(1, Math.max(0, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(x + dx * t, y + dy * t) < r
  }
  let start = 0, end = 1
  for (const [p, d] of [[x, dx], [y, dy]]) {
    if (Math.abs(d) < 1e-8) {
      if (Math.abs(p) >= r) return false
      continue
    }
    const u = (-r - p) / d, v = (r - p) / d
    start = Math.max(start, Math.min(u, v))
    end = Math.min(end, Math.max(u, v))
  }
  return end > start
}

let diagrams = 0, fields = 0, relationships = 0
function check(config: DiagramConfig, name: string) {
  const { boxes, paths, w, h } = erScene(config, 'attribute')
  if (name.startsWith('tree') || /^star\d+$/.test(name)) {
    assert.ok(Math.max(w, h) < 3 * Math.min(w, h), name + ' too elongated')
  }
  const shapes = boxes.filter(b => b.kind === 'ellipse' || b.kind === 'diamond' || b.kind === 'rectangle' && b.nodeId)
  const count = config.nodes.reduce((sum, n) => sum + (n.data.fields?.length ?? 0), 0)
  assert.equal(shapes.filter(s => s.kind === 'ellipse').length, count)
  assert.equal(paths.length, count + config.nodes.filter(n => n.type === 'erDiamond').length)
  for (const [i, box] of shapes.entries()) {
    for (const other of shapes.slice(i + 1)) {
      assert.ok(box.x + box.w <= other.x || other.x + other.w <= box.x ||
        box.y + box.h <= other.y || other.y + other.h <= box.y, name + ' overlap')
    }
  }
  for (const [i, line] of paths.entries()) {
    if (i < count) assert.equal(line.length, 2)
    for (let j = 1; j < line.length; j++) {
      for (const shape of shapes) {
        if (shape.kind === 'diamond') continue
        assert.ok(!penetrates(line[j - 1], line[j], shape), name + ' line ' + i + ' through ' + shape.kind)
      }
    }
  }
  diagrams++
  fields += count
  relationships += paths.length - count
}

check(current, 'employee')
check(staleEmployeeLayout(), 'saved employee')
function fromSql(sql: string) {
  return parseDiagram(JSON.stringify(sqlToERConfig(parseSql(sql), { mergeManyToMany: false })))
}
for (const name of ['er-routing-stress', 'er-local-model']) {
  check(fromSql(readFileSync(new URL('../docs/fixtures/' + name + '.sql', import.meta.url), 'utf8')), name)
}
for (const { id, sql } of sqlLayoutCases) check(fromSql(sql), id)
for (let i = 0; i < 180; i++) check(gridSample(i * 11939 + 4231), 'generated ' + i)
console.log('PASS field and entity clearance', { diagrams, fields, relationships })

const graph = fromSql('CREATE TABLE users(id INT PRIMARY KEY, name TEXT, age INT);' +
  'CREATE TABLE orders(id INT PRIMARY KEY, user_id INT REFERENCES users(id));')
const id = 'ent_users', link = graph.nodes.find(n => n.type === 'erDiamond')!.id
const render = prepareAttributeScene(graph)
const expected = render(graph.nodes)
const delta = { x: 26.25, y: -33.5 }
const one = moveAttribute(graph.nodes, { id, delta })
const two = moveAttribute(one, { id, field: 0, delta })
const moved = { ...graph, nodes: moveAttribute(two, { id: link, delta }) }
const first = render(one), second = render(two)
for (const [i, box] of expected.boxes.entries()) {
  if (!box.drag || box.drag.id === link) continue
  const n = box.drag.id === id ? 1 : 0
  const m = n && box.drag.field === 0 ? 2 : n
  for (const axis of ['x', 'y'] as const) {
    assert.equal(first.boxes[i][axis], box[axis] + n * delta[axis])
    assert.equal(second.boxes[i][axis], box[axis] + m * delta[axis])
  }
}
assert.deepEqual(render(moved.nodes), erScene(moved, 'attribute'))
assert.notDeepEqual(render(moved.nodes).paths.at(-1), second.paths.at(-1))
assert.equal(attributeStructure(moved), attributeStructure(graph))
assert.ok(hasAttributeMoves(moved.nodes) && !hasAttributeMoves(graph.nodes))
assert.deepEqual(resetAttributeMoves(moved.nodes), graph.nodes)
for (const mode of ['table', 'chen', 'entity'] as const) assert.deepEqual(erScene(moved, mode), erScene(graph, mode))
const flat = serializeDiagram(moved)
const restored = parseConfigPatch(JSON.stringify({ er: flat }))!.er!
assert.deepEqual(restored, moved)
assert.equal(erSvg(restored.nodes, restored.edges, { notation: 'attribute' }), erSceneSvg(render(moved.nodes)))
assert.doesNotMatch(erSceneSvg(render(moved.nodes)), /data-er-/)
assert.match(erSceneSvg(render(moved.nodes), true), /data-er-field="0"/)
for (const invalid of [null, {}, { x: '10', y: 0 }, { x: 1e8, y: -1 }]) {
  const data = structuredClone(flat)
  data.nodes[0].attributeOffset = invalid
  assert.equal(parseConfigPatch(JSON.stringify({ er: data })), null)
}
const state = configToERState(moved)
const draft = configToERState(graph)
draft.entities[0].fieldsText = 'extra INT\n' + fieldsToText(draft.entities[0].fields)
const merged = syncAttributeMoves(draft, state)
const after = configToERState(parseDiagram(erToJson(merged)))
assert.equal(after.entities[0].fields![0].attributeOffset, undefined)
assert.deepEqual(after.entities[0].fields![1].attributeOffset, delta)
assert.deepEqual(after.relationships[0].attributeOffset, delta)
state.entities[0].fieldsText = fieldsToText(state.entities[0].fields).replace(/^id /, 'account_id ')
assert.deepEqual(parseDiagram(erToJson(state)).nodes[0].data.fields![0].attributeOffset, delta)
console.log('PASS attribute drag persistence, edits, undo inputs, reset and isolation from the other modes')
